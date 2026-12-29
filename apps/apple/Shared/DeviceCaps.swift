import Foundation
import VideoToolbox

// Vad enheten spelar, utöver det som AppModel.capabilities skickar till /playback: AV1 i hårdvara och Apple TV HD:s
// gräns på 1080p. Reglerna står i PlayerCore (videoCodecs, vmax) och testas i Tests/PlayerCoreTests.swift.

enum DeviceCaps {
    /// Enheten avkodar AV1 i hårdvara (iPhone 15 Pro och senare, iPad och Mac med M-chip). Frågas en gång.
    static let av1Hardware: Bool = VTIsHardwareDecodeSupported(CMVideoCodecType(0x6176_3031)) // "av01"

    /// Modellen, t.ex. "AppleTV5,3" (Apple TV HD) eller "iPhone15,2"
    static let machine: String = {
        var u = utsname()
        uname(&u)
        return withUnsafeBytes(of: &u.machine) { raw in String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self) }
    }()

    /// vmax= för /playback (tom utan gräns)
    static var vmaxQuery: [URLQueryItem] {
        PlayerCore.vmax(machine: machine).map { [URLQueryItem(name: "vmax", value: $0)] } ?? []
    }
}
