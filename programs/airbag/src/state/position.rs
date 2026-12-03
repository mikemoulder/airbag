use anchor_lang::prelude::*;

use crate::{constants::MAX_YES_LOTS, error::AirbagError};

/// Which outcome a buyer backs.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum Side {
    /// Pays one unit per share if the level is touched before the deadline.
    Yes,
    /// Pays one unit per share if it is not.
    No,
}

/// Yes shares bought in one transaction, with the chain time they were bought.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Default, PartialEq, Eq, InitSpace)]
pub struct YesLot {
    pub shares: u64,
    pub cost: u64,
    pub bought_at: i64,
}

/// One holder's shares in one market.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub holder: Pubkey,
    /// Sum of the Yes lots' shares.
    pub yes_shares: u64,
    pub no_shares: u64,
    pub no_cost: u64,
    pub yes_lot_count: u8,
    pub bump: u8,
    pub yes_lots: [YesLot; MAX_YES_LOTS],
}

impl Position {
    pub fn add_yes_lot(&mut self, shares: u64, cost: u64, bought_at: i64) -> Result<()> {
        let i = self.yes_lot_count as usize;
        require!(i < MAX_YES_LOTS, AirbagError::PositionFull);
        self.yes_lots[i] = YesLot { shares, cost, bought_at };
        self.yes_lot_count += 1;
        self.yes_shares = self.yes_shares.checked_add(shares).ok_or(AirbagError::MathOverflow)?;
        Ok(())
    }

    pub fn add_no(&mut self, shares: u64, cost: u64) -> Result<()> {
        self.no_shares = self.no_shares.checked_add(shares).ok_or(AirbagError::MathOverflow)?;
        self.no_cost = self.no_cost.checked_add(cost).ok_or(AirbagError::MathOverflow)?;
        Ok(())
    }

    /// What a Yes resolution at `touch_time` pays this position, as (paid, of which refunded).
    ///
    /// Invariant 3, no buying after the fact: a lot bought more than `buffer_secs` before
    /// the touch pays one unit per share. A later lot is refunded at cost: whoever bought
    /// it may have seen the touch happen, and a refund leaves them no profit from that.
    /// Cost is below shares (Yes never sells above 99 cents), so a Yes resolution never
    /// pays more than `yes_shares`.
    pub fn yes_payout(&self, touch_time: i64, buffer_secs: u32) -> Result<(u64, u64)> {
        let cutoff = touch_time.saturating_sub(buffer_secs as i64);
        let mut paid: u64 = 0;
        let mut refunded: u64 = 0;
        for lot in &self.yes_lots[..self.yes_lot_count as usize] {
            let amount = if lot.bought_at < cutoff {
                lot.shares
            } else {
                refunded = refunded.checked_add(lot.cost).ok_or(AirbagError::MathOverflow)?;
                lot.cost
            };
            paid = paid.checked_add(amount).ok_or(AirbagError::MathOverflow)?;
        }
        Ok((paid, refunded))
    }
}
