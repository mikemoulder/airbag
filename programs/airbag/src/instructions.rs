//! Instructions, named by who may call them: `admin_` the pool authority, `risk_` the
//! risk authority, `lp_` liquidity providers, `user_` traders, `public_` anyone,
//! `devnet_` test-money helpers.

pub mod admin;
pub mod claim;
pub mod faucet;
pub mod liquidity;
pub mod open;
pub mod settle;
pub mod trade;
pub mod vault;

pub use admin::*;
pub use claim::*;
pub use faucet::*;
pub use liquidity::*;
pub use open::*;
pub use settle::*;
pub use trade::*;
