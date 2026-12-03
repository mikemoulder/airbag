use anchor_lang::prelude::*;

#[error_code]
pub enum AirbagError {
    // Authority
    #[msg("Only the pool authority can do this")]
    NotPoolAuthority,
    #[msg("Only the risk authority or the pool authority can do this")]
    NotRiskAuthority,
    #[msg("This position belongs to someone else")]
    NotPositionHolder,
    #[msg("New buys and markets are paused; settlement and claims still work")]
    BuysPaused,

    // Pyth price checks
    #[msg("Price account is not owned by Pyth's receiver program")]
    PriceNotPyth,
    #[msg("Account is not a Pyth PriceUpdateV2")]
    PriceWrongType,
    #[msg("Pyth price is only partially verified; full Wormhole verification is required")]
    PriceNotFullyVerified,
    #[msg("Pyth price is for a different feed than this market")]
    PriceWrongFeed,
    #[msg("Pyth price exponent does not match the asset")]
    PriceWrongExponent,
    #[msg("Pyth price is older than the pool allows")]
    PriceStale,
    #[msg("Pyth price confidence interval is too wide")]
    PriceConfidenceTooWide,
    #[msg("Pyth price is not positive")]
    PriceNotPositive,

    // Markets
    #[msg("Asset is disabled")]
    AssetDisabled,
    #[msg("Level must be positive and on the asset's tick grid")]
    LevelOffGrid,
    #[msg("Direction does not match the level's side of the current price")]
    WrongDirection,
    #[msg("Deadline must be on the 5-minute grid, between 5 minutes and 7 days away")]
    DeadlineOutOfRange,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Market deadline has passed")]
    MarketExpired,
    #[msg("The price has already touched this level")]
    LevelAlreadyTouched,
    #[msg("Touch proof was published outside the market's window")]
    TouchOutsideWindow,
    #[msg("The price in the proof has not reached the level")]
    NotTouched,
    #[msg("Market cannot resolve No before its deadline plus the grace period")]
    TooEarlyToResolve,
    #[msg("Market is not resolved yet")]
    MarketNotResolved,
    #[msg("The challenge window for this touch has closed")]
    ChallengeClosed,
    #[msg("A replacement proof must show an earlier touch")]
    ProofNotEarlier,
    #[msg("Claims open when the touch's challenge window ends")]
    ClaimsNotOpen,

    // Orders
    #[msg("Cost is above the buyer's maximum")]
    SlippageExceeded,
    #[msg("Order is below the minimum size")]
    OrderTooSmall,
    #[msg("The model rates this touch as all but certain, so Yes is not offered")]
    YesNotOffered,
    #[msg("Position already holds the maximum number of Yes lots")]
    PositionFull,
    #[msg("This market would lock more than its share of the pool")]
    MarketCapExceeded,
    #[msg("The pool cannot back this trade in full")]
    InsufficientBacking,

    // Liquidity
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Withdrawal is larger than the pool's unlocked money")]
    WithdrawExceedsFree,
    #[msg("Pool net asset value is zero")]
    PoolNavZero,

    // Admin and math
    #[msg("Volatility is outside the asset's bounds")]
    VolatilityOutOfBounds,
    #[msg("Parameter out of range")]
    InvalidParams,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Pricing math failed")]
    PricingFailed,
    #[msg("Faucet amount is above the per-call limit")]
    FaucetLimit,
}
