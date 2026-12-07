// LAN discovery: the Mac publishes its sync listener over mDNS as instance <device id>
// of SERVICE on host otaku-<device id>.local. The phone stored that device id at
// pairing, so when its saved address stops answering it looks the Mac up by id alone;
// nothing in the advert names the user, the Mac or what they watch.
//
// iOS resolves the host name through the system resolver (mDNSResponder): raw mDNS
// sockets need Apple's multicast entitlement, a host-name lookup only needs Local
// Network permission. Android browses SERVICE with mdns-sd (MainActivity holds the
// MulticastLock that lets multicast replies in).
use std::net::Ipv4Addr;
use std::time::Duration;

#[cfg_attr(target_os = "ios", allow(dead_code))] // iOS resolves the host name; Info.ios.plist names it
pub const SERVICE: &str = "_otaku-sync._tcp.local.";
const WAIT: Duration = Duration::from_secs(3);

pub fn host_name(dev_id: &str) -> String {
    format!("otaku-{dev_id}.local.")
}

/// `ip:port` dial candidates for a discovered service; empty unless it is `dev_id`'s.
#[cfg(not(target_os = "ios"))]
#[cfg_attr(target_os = "macos", allow(dead_code))] // macOS only publishes
fn candidates(s: &mdns_sd::ResolvedService, dev_id: &str) -> Vec<String> {
    if s.get_property_val_str("id") != Some(dev_id) || s.host != host_name(dev_id) {
        return vec![];
    }
    dial_addrs(s.get_addresses_v4(), &[s.port])
}

/// IPv4 only: the stored `lan_addr` and the LAN dial are `ip:port` without brackets or scope.
fn dial_addrs(ips: impl IntoIterator<Item = Ipv4Addr>, ports: &[u16]) -> Vec<String> {
    let mut ips: Vec<Ipv4Addr> = ips.into_iter().filter(|ip| !ip.is_loopback() && !ip.is_link_local()).collect();
    ips.sort();
    ips.iter().flat_map(|ip| ports.iter().map(move |p| format!("{ip}:{p}"))).collect()
}

/// Mac: publish the sync listener on `port`. Addresses follow the Mac's interfaces as
/// they change (`enable_addr_auto`), which is the case the phone needs this for. The
/// returned guard must stay alive for the advert to; dropping it shuts the daemon down
/// (sync switched off), since the daemon thread otherwise outlives its handle.
#[cfg(desktop)]
pub fn publish(dev_id: &str, port: u16) -> Result<Advert, String> {
    let d = mdns_sd::ServiceDaemon::new().map_err(|e| e.to_string())?;
    d.register(record(dev_id, port, "").map_err(|e| e.to_string())?.enable_addr_auto()).map_err(|e| e.to_string())?;
    Ok(Advert(d))
}

#[cfg(desktop)]
pub struct Advert(mdns_sd::ServiceDaemon);

#[cfg(desktop)]
impl Drop for Advert {
    fn drop(&mut self) {
        let _ = self.0.shutdown();
    }
}

#[cfg(not(target_os = "ios"))]
#[cfg_attr(mobile, allow(dead_code))] // Android only browses
fn record(dev_id: &str, port: u16, ip: &str) -> Result<mdns_sd::ServiceInfo, mdns_sd::Error> {
    mdns_sd::ServiceInfo::new(SERVICE, dev_id, &host_name(dev_id), ip, port, &[("id", dev_id)][..])
}

/// Phone: dial candidates for the paired Mac `dev_id`. `port` is the one in the stale
/// stored address; the browse path learns the real one from the SRV record.
#[cfg(any(target_os = "ios", target_os = "macos"))]
pub async fn find(dev_id: &str, port: u16) -> Vec<String> {
    let host = host_name(dev_id);
    // ponytail: the host-name path keeps the stored port; a Mac that fell back to a
    // random port (47913 taken) is found again by the host hello's `lan` once relay works.
    let lookup = tokio::time::timeout(WAIT, tokio::net::lookup_host((host.trim_end_matches('.'), port))).await;
    match lookup {
        Ok(Ok(addrs)) => {
            dial_addrs(addrs.filter_map(|a| match a.ip() { std::net::IpAddr::V4(v4) => Some(v4), _ => None }), &[port])
        }
        Ok(Err(e)) => {
            log::info!("sync discovery: {host}: {e}");
            vec![]
        }
        Err(_) => {
            log::info!("sync discovery: {host}: no answer in {WAIT:?}");
            vec![]
        }
    }
}

#[cfg(not(any(target_os = "ios", target_os = "macos")))]
pub async fn find(dev_id: &str, _port: u16) -> Vec<String> {
    static DAEMON: std::sync::OnceLock<Option<mdns_sd::ServiceDaemon>> = std::sync::OnceLock::new();
    let Some(d) = DAEMON.get_or_init(|| mdns_sd::ServiceDaemon::new().map_err(|e| log::warn!("sync discovery: {e}")).ok()) else {
        return vec![];
    };
    let Ok(rx) = d.browse(SERVICE) else { return vec![] };
    let found = tokio::time::timeout(WAIT, async {
        while let Ok(ev) = rx.recv_async().await {
            if let mdns_sd::ServiceEvent::ServiceResolved(s) = ev {
                let c = candidates(&s, dev_id);
                if !c.is_empty() {
                    return c;
                }
            }
        }
        vec![]
    })
    .await
    .unwrap_or_default();
    let _ = d.stop_browse(SERVICE);
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAC: &str = "6f1c2c4e-0b7a-4d43-9a7e-1d2f3a4b5c6d";

    #[test]
    fn record_round_trips_to_the_paired_mac_only() {
        let rec = record(MAC, 47913, "192.168.1.12").unwrap();
        assert_eq!(rec.get_fullname(), format!("{MAC}.{SERVICE}"));
        assert_eq!(rec.get_hostname(), format!("otaku-{MAC}.local."));
        let props: Vec<_> = rec.get_properties().iter().map(|p| (p.key().to_string(), p.val_str().to_string())).collect();
        assert_eq!(props, vec![("id".to_string(), MAC.to_string())], "the advert carries the device id and nothing else");
        let s = rec.as_resolved_service();
        assert_eq!(candidates(&s, MAC), vec!["192.168.1.12:47913"]);
        // Another Mac's advert (another pairing) never matches.
        assert!(candidates(&s, "someone-else").is_empty());
        // A record whose TXT id disagrees with its name is not trusted either.
        let mut forged = record("someone-else", 47913, "192.168.1.66").unwrap().as_resolved_service();
        forged.host = host_name(MAC);
        assert!(candidates(&forged, MAC).is_empty());
    }

    #[test]
    fn dial_addrs_ipv4_lan_only() {
        let ips = ["10.0.0.7", "127.0.0.1", "169.254.3.4", "192.168.1.12"].map(|s| s.parse().unwrap());
        assert_eq!(dial_addrs(ips, &[47913, 50000]), vec!["10.0.0.7:47913", "10.0.0.7:50000", "192.168.1.12:47913", "192.168.1.12:50000"]);
        assert!(dial_addrs([], &[47913]).is_empty());
    }
}
