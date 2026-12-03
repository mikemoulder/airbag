//! Reading a Pyth price the program can trust.
//!
//! Pyth's receiver program writes a `PriceUpdateV2` account after checking a price
//! message against Wormhole's guardian signatures. Pyth keeps one such account per feed
//! refreshed on devnet and mainnet, and anyone can post another from Hermes. Settlement
//! accepts any of them, as long as every check below passes.
//!
//! The account is parsed by hand (134 bytes, layout confirmed against a live devnet
//! account) rather than through `pyth-solana-receiver-sdk`, whose dependency tree pulls
//! a second, newer `solana-*` crate line into an Anchor 1.x build.
//!
//! ```text
//! offset  field
//!   0     discriminator           sha256("account:PriceUpdateV2")[..8]
//!   8     write_authority         Pubkey
//!  40     verification_level      enum: Partial { num_signatures: u8 } = 0, Full = 1
//!  41     feed_id                 [u8; 32]       (offsets assume Full, the only level accepted)
//!  73     price                   i64
//!  81     conf                    u64
//!  89     exponent                i32
//!  93     publish_time            i64
//! 101     prev_publish_time, ema_price, ema_conf, posted_slot
//! ```

use anchor_lang::prelude::*;

use crate::{constants::PYTH_RECEIVER_ID, error::AirbagError, state::Asset};

/// sha256("account:PriceUpdateV2")[..8]
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

const VERIFICATION_LEVEL_OFFSET: usize = 40;
const VERIFICATION_FULL: u8 = 1;
const VERIFICATION_PARTIAL: u8 = 0;
const MESSAGE_OFFSET: usize = 41;
const MIN_LEN: usize = MESSAGE_OFFSET + 32 + 8 + 8 + 4 + 8;

/// A price that passed the ownership, type and verification checks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VerifiedPrice {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
}

/// Parses a price account's bytes, given the program that owns it.
pub fn parse_price_update(owner: &Pubkey, data: &[u8]) -> Result<VerifiedPrice> {
    require_keys_eq!(*owner, PYTH_RECEIVER_ID, AirbagError::PriceNotPyth);
    require!(
        data.len() >= MIN_LEN && data[..8] == PRICE_UPDATE_V2_DISCRIMINATOR,
        AirbagError::PriceWrongType
    );
    match data[VERIFICATION_LEVEL_OFFSET] {
        VERIFICATION_FULL => {}
        VERIFICATION_PARTIAL => return err!(AirbagError::PriceNotFullyVerified),
        _ => return err!(AirbagError::PriceWrongType),
    }
    let m = &data[MESSAGE_OFFSET..];
    Ok(VerifiedPrice {
        feed_id: bytes::<32>(m, 0)?,
        price: i64::from_le_bytes(bytes::<8>(m, 32)?),
        conf: u64::from_le_bytes(bytes::<8>(m, 40)?),
        exponent: i32::from_le_bytes(bytes::<4>(m, 48)?),
        publish_time: i64::from_le_bytes(bytes::<8>(m, 52)?),
    })
}

fn bytes<const N: usize>(data: &[u8], at: usize) -> Result<[u8; N]> {
    data.get(at..at + N)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| error!(AirbagError::PriceWrongType))
}

impl VerifiedPrice {
    /// Loads and verifies a price account passed to an instruction.
    pub fn load(account: &AccountInfo) -> Result<Self> {
        let data = account.try_borrow_data()?;
        parse_price_update(account.owner, &data)
    }

    /// The price must be for this asset's feed and exponent, positive, and precise:
    /// confidence / price within `max_conf_bps`.
    pub fn check_for_asset(&self, asset: &Asset, max_conf_bps: u32) -> Result<()> {
        require!(self.feed_id == asset.feed_id, AirbagError::PriceWrongFeed);
        require!(self.exponent == asset.exponent, AirbagError::PriceWrongExponent);
        require!(self.price > 0, AirbagError::PriceNotPositive);
        require!(
            self.conf as u128 * 10_000 <= self.price as u128 * max_conf_bps as u128,
            AirbagError::PriceConfidenceTooWide
        );
        Ok(())
    }

    /// The price must have been published at most `max_age_secs` before `now`.
    pub fn check_fresh(&self, now: i64, max_age_secs: u32) -> Result<()> {
        require!(
            now.saturating_sub(self.publish_time) <= max_age_secs as i64,
            AirbagError::PriceStale
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pyth's SOL/USD account on devnet, captured Dec 3 2026.
    const DEVNET_SOL_USD: &[u8] = include_bytes!("../tests/fixtures/pyth-sol-usd-devnet.bin");
    const SOL_USD_FEED: &str = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

    fn code(e: Error) -> u32 {
        match e {
            Error::AnchorError(a) => a.error_code_number,
            Error::ProgramError(_) => u32::MAX,
        }
    }

    fn expect(result: Result<VerifiedPrice>, want: AirbagError) {
        assert_eq!(code(result.unwrap_err()), u32::from(want));
    }

    #[test]
    fn parses_a_real_devnet_account() {
        let p = parse_price_update(&PYTH_RECEIVER_ID, DEVNET_SOL_USD).unwrap();
        let feed: String = p.feed_id.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(feed, SOL_USD_FEED);
        assert_eq!(p.price, 6_592_053_192); // $65.92
        assert_eq!(p.conf, 5_677_658);
        assert_eq!(p.exponent, -8);
        assert_eq!(p.publish_time, 1_796_310_066);
    }

    #[test]
    fn rejects_accounts_not_written_by_pyth() {
        expect(parse_price_update(&Pubkey::new_unique(), DEVNET_SOL_USD), AirbagError::PriceNotPyth);
    }

    #[test]
    fn rejects_other_account_types_and_short_data() {
        let mut data = DEVNET_SOL_USD.to_vec();
        data[0] ^= 1;
        expect(parse_price_update(&PYTH_RECEIVER_ID, &data), AirbagError::PriceWrongType);
        expect(parse_price_update(&PYTH_RECEIVER_ID, &DEVNET_SOL_USD[..60]), AirbagError::PriceWrongType);
    }

    #[test]
    fn rejects_partially_verified_prices() {
        let mut data = DEVNET_SOL_USD.to_vec();
        data[VERIFICATION_LEVEL_OFFSET] = VERIFICATION_PARTIAL;
        expect(parse_price_update(&PYTH_RECEIVER_ID, &data), AirbagError::PriceNotFullyVerified);
        data[VERIFICATION_LEVEL_OFFSET] = 7;
        expect(parse_price_update(&PYTH_RECEIVER_ID, &data), AirbagError::PriceWrongType);
    }

    #[test]
    fn freshness_window() {
        let p = parse_price_update(&PYTH_RECEIVER_ID, DEVNET_SOL_USD).unwrap();
        assert!(p.check_fresh(p.publish_time + 60, 60).is_ok());
        assert!(p.check_fresh(p.publish_time - 5, 60).is_ok());
        assert_eq!(code(p.check_fresh(p.publish_time + 61, 60).unwrap_err()), u32::from(AirbagError::PriceStale));
    }
}
