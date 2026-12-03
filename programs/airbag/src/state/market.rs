use anchor_lang::prelude::*;

use crate::error::AirbagError;

/// Which way the price has to move to touch the level, fixed when the market opens.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum Direction {
    /// The level was above the price when the market opened.
    Up,
    /// The level was below the price when the market opened.
    Down,
}

impl Direction {
    /// The direction from `price` to `level`; `None` when they are equal.
    pub fn between(price: i64, level: i64) -> Option<Self> {
        airbag_math::Direction::between(price, level).map(|d| match d {
            airbag_math::Direction::Up => Direction::Up,
            airbag_math::Direction::Down => Direction::Down,
        })
    }

    /// Whether `price` is at or past `level`.
    pub fn is_touched(self, price: i64, level: i64) -> bool {
        match self {
            Direction::Up => price >= level,
            Direction::Down => price <= level,
        }
    }

    /// The byte used in the market's PDA seeds.
    pub fn seed(self) -> u8 {
        match self {
            Direction::Up => 0,
            Direction::Down => 1,
        }
    }
}

/// A market's life. Open moves to exactly one resolution and never moves again.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Open,
    /// A fully verified Pyth price at or past the level, published inside the window.
    /// Until `resolved_at + challenge_secs`, an earlier proof may replace this one.
    ResolvedYes {
        touch_time: i64,
        price: i64,
        conf: u64,
        prover: Pubkey,
        resolved_at: i64,
    },
    /// No touch was proven by the deadline plus the grace period.
    ResolvedNo { resolved_at: i64 },
}

impl MarketStatus {
    /// Open -> ResolvedYes.
    pub fn prove_touch(
        self,
        touch_time: i64,
        price: i64,
        conf: u64,
        prover: Pubkey,
        now: i64,
    ) -> Result<Self> {
        match self {
            MarketStatus::Open => Ok(MarketStatus::ResolvedYes {
                touch_time,
                price,
                conf,
                prover,
                resolved_at: now,
            }),
            _ => err!(AirbagError::MarketNotOpen),
        }
    }

    /// ResolvedYes -> ResolvedYes with an earlier touch, inside the challenge window.
    /// The window does not restart, so a challenge cannot delay claims.
    pub fn correct_touch(
        self,
        touch_time: i64,
        price: i64,
        conf: u64,
        prover: Pubkey,
        now: i64,
        challenge_secs: u32,
    ) -> Result<Self> {
        match self {
            MarketStatus::ResolvedYes { touch_time: proven, resolved_at, .. } => {
                require!(now < resolved_at + challenge_secs as i64, AirbagError::ChallengeClosed);
                require!(touch_time < proven, AirbagError::ProofNotEarlier);
                Ok(MarketStatus::ResolvedYes { touch_time, price, conf, prover, resolved_at })
            }
            _ => err!(AirbagError::MarketNotOpen),
        }
    }

    /// When holders may claim: after the challenge window for Yes, at once for No.
    pub fn claims_open_at(self, challenge_secs: u32) -> Option<i64> {
        match self {
            MarketStatus::Open => None,
            MarketStatus::ResolvedYes { resolved_at, .. } => Some(resolved_at + challenge_secs as i64),
            MarketStatus::ResolvedNo { resolved_at } => Some(resolved_at),
        }
    }

    /// Open -> ResolvedNo, once the deadline plus grace has passed.
    pub fn expire(self, now: i64, deadline: i64, grace_secs: u32) -> Result<Self> {
        match self {
            MarketStatus::Open => {
                require!(now > deadline + grace_secs as i64, AirbagError::TooEarlyToResolve);
                Ok(MarketStatus::ResolvedNo { resolved_at: now })
            }
            _ => err!(AirbagError::MarketNotOpen),
        }
    }
}

/// "Will the price touch `level` before `deadline`?"
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub pool: Pubkey,
    pub asset: Pubkey,
    pub feed_id: [u8; 32],
    pub level: i64,
    pub direction: Direction,
    pub deadline: i64,
    /// Touch proofs must be published at or after this time.
    pub opened_at: i64,
    /// Paid the account's rent.
    pub creator: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub yes_premiums: u64,
    pub no_premiums: u64,
    /// This market's part of `Pool::reserved`.
    pub reserved: u64,
    /// This market's part of `Pool::marked_liabilities`.
    pub marked: u64,
    /// Position accounts not yet claimed.
    pub positions: u32,
    pub bump: u8,
    pub _padding: [u8; 32],
    /// Last, because its size depends on the variant; its tag byte stays at a fixed
    /// offset, so `getProgramAccounts` can filter open markets.
    pub status: MarketStatus,
}

impl Market {
    /// The most this market can pay out. Yes lots bought after a touch are refunded at
    /// cost, never more than their shares, so a Yes resolution pays at most `yes_shares`.
    pub fn worst_case_payout(&self) -> u64 {
        self.yes_shares.max(self.no_shares)
    }

    pub fn premiums(&self) -> u64 {
        self.yes_premiums.saturating_add(self.no_premiums)
    }

    /// What the pool loses on this market's worse outcome, after keeping all premiums.
    pub fn worst_case_loss(&self) -> u64 {
        self.worst_case_payout().saturating_sub(self.premiums())
    }

    pub fn is_open(&self) -> bool {
        matches!(self.status, MarketStatus::Open)
    }
}
