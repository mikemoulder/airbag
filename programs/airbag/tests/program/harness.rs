//! A LiteSVM world for the Airbag program: the compiled program, SPL Token, a funded
//! pool, the SOL asset, and Pyth price accounts written in the receiver's exact format.

use airbag::{
    constants::PYTH_RECEIVER_ID,
    state::{Direction, Market, Pool, PoolParams, Position, Side},
    AddAssetArgs,
};
use anchor_lang::{
    prelude::Pubkey,
    solana_program::{instruction::Instruction, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use litesvm::{
    types::{FailedTransactionMetadata, TransactionMetadata},
    LiteSVM,
};
use solana_account::Account;
use solana_clock::Clock;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

pub const SOL_FEED: &str = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
pub const EXPO: i32 = -8;
/// $0.01 at exponent -8.
pub const TICK: u64 = 1_000_000;
pub const SIGMA_BPS: u32 = 7_500;
/// A start time on the 5-minute grid.
pub const T0: i64 = 1_800_000_000;
/// $1 in USDC base units, and one share's payout.
pub const USD: u64 = 1_000_000;

/// Pyth's SOL/USD PriceUpdateV2 on devnet, captured Dec 3 2026.
const PYTH_FIXTURE: &[u8] = include_bytes!("../fixtures/pyth-sol-usd-devnet.bin");

pub type TxResult = Result<TransactionMetadata, FailedTransactionMetadata>;

/// Dollars at the feed's exponent: `dollars(65.92)` = 6_592_000_000.
pub fn dollars(d: f64) -> i64 {
    (d * 100.0).round() as i64 * TICK as i64
}

pub fn feed_id() -> [u8; 32] {
    let mut id = [0u8; 32];
    for (i, b) in id.iter_mut().enumerate() {
        *b = u8::from_str_radix(&SOL_FEED[2 * i..2 * i + 2], 16).unwrap();
    }
    id
}

/// A fresh address with no account behind it.
pub fn unique() -> Pubkey {
    Keypair::new().pubkey()
}

pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &airbag::ID).0
}

pub fn event_authority() -> Pubkey {
    pda(&[b"__event_authority"])
}

/// The Anchor error number a failed transaction ended with.
pub fn error_code(result: &TxResult) -> Option<u32> {
    use solana_instruction_error::InstructionError;
    use solana_transaction_error::TransactionError;
    match result {
        Err(f) => match &f.err {
            TransactionError::InstructionError(_, InstructionError::Custom(code)) => Some(*code),
            _ => None,
        },
        Ok(_) => None,
    }
}

#[track_caller]
pub fn assert_error(result: &TxResult, expected: airbag::error::AirbagError) {
    let want = u32::from(expected);
    match result {
        Ok(_) => panic!("expected {expected:?} ({want}), but the transaction succeeded"),
        Err(f) => assert_eq!(
            error_code(result),
            Some(want),
            "expected {expected:?} ({want}), got {:?}\nlogs: {:#?}",
            f.err,
            f.meta.logs
        ),
    }
}

#[track_caller]
pub fn assert_ok(result: &TxResult) -> &TransactionMetadata {
    match result {
        Ok(meta) => meta,
        Err(f) => panic!("transaction failed: {:?}\nlogs: {:#?}", f.err, f.meta.logs),
    }
}

/// A USDC-funded wallet.
pub struct User {
    pub key: Keypair,
    pub usdc: Pubkey,
}

impl User {
    pub fn pubkey(&self) -> Pubkey {
        self.key.pubkey()
    }
}

pub struct Env {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub usdc_mint: Pubkey,
    pub pool: Pubkey,
    pub vault: Pubkey,
    pub share_mint: Pubkey,
    pub asset: Pubkey,
    /// The price account tests overwrite, like Pyth's sponsored feed account.
    pub price: Pubkey,
    pub now: i64,
}

impl Env {
    pub fn new() -> Self {
        Self::with_params(PoolParams::DEFAULT)
    }

    pub fn with_params(params: PoolParams) -> Self {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/airbag.so"));
        svm.add_program(airbag::ID, bytes).unwrap();
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 100_000_000_000).unwrap();

        let usdc_mint = pda(&[b"test_usdc"]);
        let pool = pda(&[b"pool", usdc_mint.as_ref()]);
        let vault = pda(&[b"vault", pool.as_ref()]);
        let share_mint = pda(&[b"share_mint", pool.as_ref()]);
        let asset = pda(&[b"asset", pool.as_ref(), &feed_id()]);
        let mut env = Env {
            svm,
            admin,
            usdc_mint,
            pool,
            vault,
            share_mint,
            asset,
            price: unique(),
            now: T0,
        };
        env.set_time(T0);

        let init_usdc = env.ix_init_test_usdc(&env.admin.pubkey());
        let init_pool = env.ix(
            airbag::accounts::AdminInitPool {
                authority: env.admin.pubkey(),
                usdc_mint,
                pool,
                vault,
                share_mint,
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::AdminInitPool { params, risk_authority: env.admin.pubkey() },
        );
        let add_asset = env.ix(
            airbag::accounts::AdminAddAsset {
                authority: env.admin.pubkey(),
                pool,
                asset,
                system_program: system_program::ID,
            },
            airbag::instruction::AdminAddAsset {
                args: AddAssetArgs {
                    feed_id: feed_id(),
                    symbol: *b"SOL\0\0\0\0\0",
                    exponent: EXPO,
                    level_tick: TICK,
                    sigma_bps: SIGMA_BPS,
                    min_sigma_bps: 2_000,
                    max_sigma_bps: 30_000,
                },
            },
        );
        let admin = env.admin.insecure_clone();
        assert_ok(&env.send(&[init_usdc, init_pool, add_asset], &[&admin]));
        env
    }

    // ---- time and prices -------------------------------------------------------------

    pub fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = unix_timestamp;
        clock.slot += 1;
        self.svm.set_sysvar(&clock);
        self.now = unix_timestamp;
    }

    pub fn advance(&mut self, secs: i64) {
        self.set_time(self.now + secs);
    }

    /// Writes a fully verified SOL/USD PriceUpdateV2 owned by Pyth's receiver.
    pub fn post_price(&mut self, account: Pubkey, price: i64, conf: u64, publish_time: i64) {
        let data = price_update_bytes(price, conf, publish_time);
        self.set_raw(account, PYTH_RECEIVER_ID, data);
    }

    /// Posts `price` to the shared price account, published now.
    pub fn price_now(&mut self, price: i64) {
        let (account, now) = (self.price, self.now);
        self.post_price(account, price, (price / 2_000) as u64, now);
    }

    pub fn set_raw(&mut self, account: Pubkey, owner: Pubkey, data: Vec<u8>) {
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(account, Account { lamports, data, owner, executable: false, rent_epoch: 0 })
            .unwrap();
    }

    // ---- wallets ---------------------------------------------------------------------

    /// A new wallet holding `usdc` base units of test USDC in a token account.
    pub fn user(&mut self, usdc: u64) -> User {
        let key = Keypair::new();
        self.svm.airdrop(&key.pubkey(), 10_000_000_000).unwrap();
        let account = unique();
        let mint = self.usdc_mint;
        self.set_raw(account, anchor_spl::token::ID, token_account_bytes(&mint, &key.pubkey(), usdc));
        User { key, usdc: account }
    }

    /// An empty token account for `mint`, owned by `owner`.
    pub fn token_account(&mut self, mint: Pubkey, owner: Pubkey) -> Pubkey {
        let account = unique();
        self.set_raw(account, anchor_spl::token::ID, token_account_bytes(&mint, &owner, 0));
        account
    }

    // ---- reading state ---------------------------------------------------------------

    pub fn account<T: AccountDeserialize>(&self, address: &Pubkey) -> Option<T> {
        let account = self.svm.get_account(address)?;
        if account.data.is_empty() {
            return None;
        }
        T::try_deserialize(&mut account.data.as_slice()).ok()
    }

    pub fn pool_state(&self) -> Pool {
        self.account(&self.pool).unwrap()
    }

    pub fn market_state(&self, market: &Pubkey) -> Market {
        self.account(market).unwrap()
    }

    pub fn position_state(&self, position: &Pubkey) -> Option<Position> {
        self.account(position)
    }

    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        let data = self.svm.get_account(token_account).unwrap().data;
        u64::from_le_bytes(data[64..72].try_into().unwrap())
    }

    pub fn vault_balance(&self) -> u64 {
        self.balance(&self.vault)
    }

    // ---- transactions ----------------------------------------------------------------

    pub fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> TxResult {
        self.svm.expire_blockhash();
        let payer = signers[0].pubkey();
        let msg = Message::new_with_blockhash(ixs, Some(&payer), &self.svm.latest_blockhash());
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
        self.svm.send_transaction(tx)
    }

    pub fn ix(&self, accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
        Instruction::new_with_bytes(airbag::ID, &data.data(), accounts.to_account_metas(None))
    }

    pub fn market_address(&self, level: i64, deadline: i64, direction: Direction) -> Pubkey {
        pda(&[
            b"market",
            self.asset.as_ref(),
            &level.to_le_bytes(),
            &deadline.to_le_bytes(),
            &[direction.seed()],
        ])
    }

    pub fn position_address(&self, market: &Pubkey, holder: &Pubkey) -> Pubkey {
        pda(&[b"position", market.as_ref(), holder.as_ref()])
    }

    pub fn ix_init_test_usdc(&self, payer: &Pubkey) -> Instruction {
        self.ix(
            airbag::accounts::DevnetInitTestUsdc {
                payer: *payer,
                test_usdc_mint: self.usdc_mint,
                token_program: anchor_spl::token::ID,
                system_program: system_program::ID,
            },
            airbag::instruction::DevnetInitTestUsdc {},
        )
    }

    pub fn faucet(&mut self, user: &User, amount: u64) -> TxResult {
        let ix = self.ix(
            airbag::accounts::DevnetClaimTestUsdc {
                claimer: user.pubkey(),
                test_usdc_mint: self.usdc_mint,
                claimer_usdc: user.usdc,
                token_program: anchor_spl::token::ID,
            },
            airbag::instruction::DevnetClaimTestUsdc { amount },
        );
        self.send(&[ix], &[&user.key])
    }

    /// An LP share account for `user`, created on first use.
    pub fn shares_account(&mut self, user: &User) -> Pubkey {
        let mint = self.share_mint;
        self.token_account(mint, user.pubkey())
    }

    pub fn deposit(&mut self, user: &User, shares_account: Pubkey, amount: u64) -> TxResult {
        let ix = self.ix(
            airbag::accounts::LpDeposit {
                provider: user.pubkey(),
                pool: self.pool,
                vault: self.vault,
                share_mint: self.share_mint,
                provider_usdc: user.usdc,
                provider_shares: shares_account,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::LpDeposit { amount },
        );
        self.send(&[ix], &[&user.key])
    }

    pub fn withdraw(&mut self, user: &User, shares_account: Pubkey, shares: u64) -> TxResult {
        let ix = self.ix(
            airbag::accounts::LpWithdraw {
                provider: user.pubkey(),
                pool: self.pool,
                vault: self.vault,
                share_mint: self.share_mint,
                provider_usdc: user.usdc,
                provider_shares: shares_account,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::LpWithdraw { shares },
        );
        self.send(&[ix], &[&user.key])
    }

    /// A funded LP that has deposited `amount`.
    pub fn fund_pool(&mut self, amount: u64) -> (User, Pubkey) {
        let lp = self.user(amount);
        let shares = self.shares_account(&lp);
        assert_ok(&self.deposit(&lp, shares, amount));
        (lp, shares)
    }

    pub fn ix_create_market(&self, creator: &Pubkey, price: Pubkey, level: i64, deadline: i64, direction: Direction) -> Instruction {
        self.ix(
            airbag::accounts::UserCreateMarket {
                creator: *creator,
                pool: self.pool,
                asset: self.asset,
                price_update: price,
                market: self.market_address(level, deadline, direction),
                system_program: system_program::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::UserCreateMarket { level, deadline, direction },
        )
    }

    pub fn create_market(&mut self, creator: &User, level: i64, deadline: i64, direction: Direction) -> TxResult {
        let ix = self.ix_create_market(&creator.pubkey(), self.price, level, deadline, direction);
        self.send(&[ix], &[&creator.key])
    }

    pub fn ix_open_position(&self, holder: &Pubkey, market: &Pubkey) -> Instruction {
        self.ix(
            airbag::accounts::UserOpenPosition {
                holder: *holder,
                market: *market,
                position: self.position_address(market, holder),
                system_program: system_program::ID,
            },
            airbag::instruction::UserOpenPosition {},
        )
    }

    pub fn open_position(&mut self, holder: &User, market: &Pubkey) -> TxResult {
        let ix = self.ix_open_position(&holder.pubkey(), market);
        self.send(&[ix], &[&holder.key])
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ix_buy(&self, buyer: &User, market: &Pubkey, position: &Pubkey, price: Pubkey, side: Side, shares: u64, max_cost: u64) -> Instruction {
        self.ix(
            airbag::accounts::UserBuy {
                buyer: buyer.pubkey(),
                pool: self.pool,
                asset: self.asset,
                market: *market,
                position: *position,
                price_update: price,
                buyer_usdc: buyer.usdc,
                vault: self.vault,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::UserBuy { side, shares, max_cost },
        )
    }

    /// Buys with the shared price account, opening the position first when needed.
    pub fn buy(&mut self, buyer: &User, market: &Pubkey, side: Side, shares: u64, max_cost: u64) -> TxResult {
        let position = self.position_address(market, &buyer.pubkey());
        let mut ixs = Vec::new();
        if self.svm.get_account(&position).map_or(true, |a| a.data.is_empty()) {
            ixs.push(self.ix_open_position(&buyer.pubkey(), market));
        }
        ixs.push(self.ix_buy(buyer, market, &position, self.price, side, shares, max_cost));
        self.send(&ixs, &[&buyer.key])
    }

    pub fn settle_touch_with(&mut self, prover: &User, market: &Pubkey, price_account: Pubkey) -> TxResult {
        let ix = self.ix(
            airbag::accounts::PublicSettleTouch {
                prover: prover.pubkey(),
                pool: self.pool,
                asset: self.asset,
                market: *market,
                price_update: price_account,
                vault: self.vault,
                prover_usdc: prover.usdc,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::PublicSettleTouch {},
        );
        self.send(&[ix], &[&prover.key])
    }

    pub fn settle_touch(&mut self, prover: &User, market: &Pubkey) -> TxResult {
        let price = self.price;
        self.settle_touch_with(prover, market, price)
    }

    pub fn settle_no(&mut self, settler: &User, market: &Pubkey) -> TxResult {
        let ix = self.ix(
            airbag::accounts::PublicSettleNo {
                settler: settler.pubkey(),
                pool: self.pool,
                market: *market,
                vault: self.vault,
                settler_usdc: settler.usdc,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::PublicSettleNo {},
        );
        self.send(&[ix], &[&settler.key])
    }

    /// `claimer` pushes `holder`'s payout to the holder's USDC account.
    pub fn claim_for(&mut self, claimer: &User, holder: &User, market: &Pubkey) -> TxResult {
        let ix = self.ix(
            airbag::accounts::PublicClaim {
                claimer: claimer.pubkey(),
                pool: self.pool,
                market: *market,
                position: self.position_address(market, &holder.pubkey()),
                holder: holder.pubkey(),
                holder_usdc: holder.usdc,
                vault: self.vault,
                token_program: anchor_spl::token::ID,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::PublicClaim {},
        );
        self.send(&[ix], &[&claimer.key])
    }

    pub fn claim(&mut self, holder: &User, market: &Pubkey) -> TxResult {
        self.claim_for(holder, holder, market)
    }

    pub fn set_operating_state(&mut self, state: airbag::state::OperatingState) -> TxResult {
        let ix = self.ix(
            airbag::accounts::AdminSetOperatingState {
                authority: self.admin.pubkey(),
                pool: self.pool,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::AdminSetOperatingState { operating_state: state },
        );
        let admin = self.admin.insecure_clone();
        self.send(&[ix], &[&admin])
    }

    pub fn set_volatility(&mut self, signer: &Keypair, sigma_bps: u32) -> TxResult {
        let ix = self.ix(
            airbag::accounts::RiskSetVolatility {
                signer: signer.pubkey(),
                pool: self.pool,
                asset: self.asset,
                event_authority: event_authority(),
                program: airbag::ID,
            },
            airbag::instruction::RiskSetVolatility { sigma_bps },
        );
        self.send(&[ix], &[signer])
    }

    /// The cost the program will charge, computed with the same math crate off chain.
    pub fn expected_cost(&self, spot: i64, level: i64, deadline: i64, side: Side, shares: u64, busy: bool) -> u64 {
        let params = self.pool_state().params;
        let q = airbag_math::quote(spot, level, SIGMA_BPS, deadline - self.now, &params.pricing(), busy).unwrap();
        let unit = match side {
            Side::Yes => q.yes_price,
            Side::No => q.no_price,
        };
        airbag_math::cost_of(shares, unit).unwrap()
    }
}

/// A PriceUpdateV2 in the receiver's layout, Full verification, SOL/USD feed.
pub fn price_update_bytes(price: i64, conf: u64, publish_time: i64) -> Vec<u8> {
    let mut d = PYTH_FIXTURE.to_vec();
    d[40] = 1; // VerificationLevel::Full
    d[41..73].copy_from_slice(&feed_id());
    d[73..81].copy_from_slice(&price.to_le_bytes());
    d[81..89].copy_from_slice(&conf.to_le_bytes());
    d[89..93].copy_from_slice(&EXPO.to_le_bytes());
    d[93..101].copy_from_slice(&publish_time.to_le_bytes());
    d[101..109].copy_from_slice(&(publish_time - 1).to_le_bytes());
    d
}

/// An initialized SPL token account (165 bytes).
pub fn token_account_bytes(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // AccountState::Initialized
    d
}

