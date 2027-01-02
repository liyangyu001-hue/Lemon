pub mod harness;
pub mod identity;
pub mod mdns;
pub mod pairing;
pub mod security;
pub mod types;
pub mod ws;

pub use identity::{format_device_id, DeviceIdentity, IdentityError};
pub use mdns::{DiscoveredPeer, MDNS_SERVICE_TYPE};
pub use pairing::{
    generate_six_digit_pin, is_valid_pin_format, PairPinResponse, PairRequest, PairResponse,
    PairedDevicePublic, PairingVerifyError, PIN_MAX_ATTEMPTS, PIN_TTL_SECONDS,
};
pub use ws::{MasterFrame, WorkerFrame, PROTOCOL_VERSION};
