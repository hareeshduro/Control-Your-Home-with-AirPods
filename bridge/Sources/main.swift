// AirPods Home Bridge
// Reads AirPods head-tracking (CMHeadphoneMotionManager) on macOS 14+
// and streams it as JSON over a local WebSocket (ws://127.0.0.1:8765).
//
// Messages sent to clients:
//   {"type":"status","airpods":true,"available":true,"auth":"authorized","clients":1}
//   {"type":"motion","t":12.345,"pitch":0.01,"yaw":-0.2,"roll":0.03,"q":[x,y,z,w],"rr":[x,y,z]}
//   {"type":"press","kind":"single|double|triple"}   AirPods stem presses
//   {"type":"volume","steps":1}                      AirPods volume swipe -> Wall Light brightness (Mac keys stay normal)
//   {"type":"battery","name":"…","left":54,"right":74,"case":null}
// Messages accepted from the UI:
//   {"cmd":"stem","on":true}   {"cmd":"volume","on":true}
// Angles are radians, straight from CoreMotion. The web UI handles recentering and gestures.

import AppKit
import AVFoundation
import CoreAudio
import CoreMotion
import MediaPlayer
import Network

let kPort: UInt16 = {
    if let s = ProcessInfo.processInfo.environment["HEADLIGHT_PORT"], let p = UInt16(s) { return p }
    return 8765
}()

func log(_ s: String) {
    let line = "[AirPods Home] \(s)\n"
    FileHandle.standardError.write(line.data(using: .utf8)!)
}

// MARK: - WebSocket server (Network.framework, no dependencies)

final class MotionServer {
    private var listener: NWListener?
    private var clients: [ObjectIdentifier: NWConnection] = [:]
    private let queue = DispatchQueue(label: "headlight.ws")
    private var lastStatus: Data?
    var onClientCount: ((Int) -> Void)?
    var onCommand: (([String: Any]) -> Void)?

    func start(port: UInt16) throws {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        // Loopback only: nothing on your network can read your head movements.
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)

        let l = try NWListener(using: params)
        l.newConnectionHandler = { [weak self] c in self?.accept(c) }
        l.stateUpdateHandler = { state in
            switch state {
            case .ready: log("WebSocket listening on ws://127.0.0.1:\(port)")
            case .failed(let e): log("Listener failed: \(e)")
            default: break
            }
        }
        l.start(queue: queue)
        listener = l
    }

    private func accept(_ c: NWConnection) {
        let id = ObjectIdentifier(c)
        c.stateUpdateHandler = { [weak self] st in
            guard let self else { return }
            switch st {
            case .ready:
                self.clients[id] = c
                if let s = self.lastStatus { self.send(s, to: c) }
                self.countChanged()
            case .failed, .cancelled:
                self.clients.removeValue(forKey: id)
                self.countChanged()
            default: break
            }
        }
        c.start(queue: queue)
        receive(on: c)
    }

    private func receive(on c: NWConnection) {
        c.receiveMessage { [weak self] data, ctx, _, error in
            if error != nil { c.cancel(); return }
            if let meta = ctx?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata,
               meta.opcode == .close {
                c.cancel(); return
            }
            if let data, let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                DispatchQueue.main.async { self?.onCommand?(obj) }
            }
            self?.receive(on: c)
        }
    }

    private func countChanged() {
        let n = clients.count
        DispatchQueue.main.async { self.onClientCount?(n) }
    }

    private func send(_ data: Data, to c: NWConnection) {
        let meta = NWProtocolWebSocket.Metadata(opcode: .text)
        let ctx = NWConnection.ContentContext(identifier: "msg", metadata: [meta])
        c.send(content: data, contentContext: ctx, isComplete: true, completion: .contentProcessed { _ in })
    }

    func broadcast(_ s: String, isStatus: Bool = false) {
        guard let data = s.data(using: .utf8) else { return }
        queue.async {
            if isStatus { self.lastStatus = data }
            for c in self.clients.values { self.send(data, to: c) }
        }
    }
}

// MARK: - AirPods head tracking

final class HeadTracker: NSObject, CMHeadphoneMotionManagerDelegate {
    let manager = CMHeadphoneMotionManager()
    var onMotion: ((CMDeviceMotion) -> Void)?
    var onConnection: ((Bool) -> Void)?
    private(set) var connected = false

    var available: Bool { manager.isDeviceMotionAvailable }

    var authString: String {
        switch CMHeadphoneMotionManager.authorizationStatus() {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }

    func start() {
        manager.delegate = self
        guard manager.isDeviceMotionAvailable else {
            log("Headphone motion is not available on this Mac (needs macOS 14+).")
            return
        }
        manager.startDeviceMotionUpdates(to: .main) { [weak self] motion, error in
            guard let self else { return }
            if let error { log("Motion error: \(error.localizedDescription)"); return }
            guard let motion else { return }
            if !self.connected { self.setConnected(true) }
            self.onMotion?(motion)
        }
        log("Waiting for AirPods motion… (auth: \(authString))")
    }

    private func setConnected(_ v: Bool) {
        connected = v
        onConnection?(v)
    }

    func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) {
        log("AirPods connected")
        setConnected(true)
    }

    func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        log("AirPods disconnected")
        setConnected(false)
    }
}

// MARK: - AirPods stem presses
// AirPods Pro stem presses arrive on macOS as media commands (play/pause, next, previous).
// We become the "Now Playing" app by looping silence, so those presses come to us.
// Press-and-hold (noise control) is handled by macOS itself and is not available to apps.

final class StemControls {
    var onPress: ((String) -> Void)?
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private var attached = false
    private var targets: [(MPRemoteCommand, Any)] = []
    private var lastSingle: TimeInterval = 0
    private var keepAlive: Timer?
    private var cfgObserver: NSObjectProtocol?
    private(set) var enabled = false

    func start() {
        guard !enabled else { return }
        enabled = true
        let cc = MPRemoteCommandCenter.shared()
        let map: [(MPRemoteCommand, String)] = [
            (cc.togglePlayPauseCommand, "single"), (cc.playCommand, "single"), (cc.pauseCommand, "single"),
            (cc.nextTrackCommand, "double"), (cc.previousTrackCommand, "triple"),
        ]
        for (cmd, kind) in map {
            cmd.isEnabled = true
            let token = cmd.addTarget { [weak self] _ in
                self?.fire(kind)
                return .success
            }
            targets.append((cmd, token))
        }
        startSilence()
        claimNowPlaying()
        // AirPods connecting / the output changing stops the audio engine, and macOS then
        // hands the stem buttons to another app. Restart it whenever that happens...
        cfgObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            log("Audio output changed: restarting stem audio")
            self?.restartAudio()
        }
        // ...and check every few seconds that we are still the "now playing" app.
        keepAlive = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
            guard let self = self, self.enabled else { return }
            if !self.engine.isRunning || !self.player.isPlaying { self.restartAudio() }
            self.claimNowPlaying()
        }
        log("Stem controls on (press 1x / 2x / 3x)")
    }

    func stop() {
        guard enabled else { return }
        enabled = false
        for (cmd, token) in targets { cmd.removeTarget(token) }
        targets.removeAll()
        keepAlive?.invalidate(); keepAlive = nil
        if let o = cfgObserver { NotificationCenter.default.removeObserver(o) }
        cfgObserver = nil
        player.stop()
        engine.stop()
        MPNowPlayingInfoCenter.default().playbackState = .stopped
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        log("Stem controls off")
    }

    private func fire(_ kind: String) {
        let now = Date().timeIntervalSince1970
        if kind == "single" {           // play / pause / toggle can all arrive for one press
            if now - lastSingle < 0.35 { return }
            lastSingle = now
        }
        claimNowPlaying()               // stay "playing" so the next press comes to us too
        log("Stem press: \(kind)")
        onPress?(kind)
    }

    private let started = Date()
    private func claimNowPlaying() {
        let c = MPNowPlayingInfoCenter.default()
        c.nowPlayingInfo = [
            MPMediaItemPropertyTitle: "Control Your Home",
            MPMediaItemPropertyArtist: "DURO Automation",
            MPMediaItemPropertyPlaybackDuration: 86400.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: Date().timeIntervalSince(started),
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]
        c.playbackState = .playing
    }

    private func restartAudio() {
        player.stop()
        engine.stop()
        startSilence()
        claimNowPlaying()
    }

    private func startSilence() {
        guard let fmt = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2),
              let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: 44100) else { return }
        buf.frameLength = 44100
        if let ch = buf.floatChannelData {
            for c in 0..<Int(fmt.channelCount) { for i in 0..<Int(buf.frameLength) { ch[c][i] = Float.random(in: -1...1) * 0.00002 } } // ~ -94 dB
        }
        if !attached {
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: fmt)
            attached = true
        }
        engine.mainMixerNode.outputVolume = 1
        do { try engine.start() } catch { log("Audio engine failed: \(error)"); return }
        player.scheduleBuffer(buf, at: nil, options: .loops)
        player.play()
    }
}

// MARK: - Volume knob
// Turns the system volume (AirPods Pro stem swipe, or the Mac's volume keys) into an
// endless brightness knob: every step up/down is reported, then the volume is put back.

final class VolumeKnob {
    var onStep: ((Int) -> Void)?
    private(set) var enabled = false
    private var device = AudioObjectID(kAudioObjectUnknown)
    private var anchor: Float32 = 0.5
    private var ignoreUntil = Date.distantPast
    private var volBlock: AudioObjectPropertyListenerBlock?
    private var devBlock: AudioObjectPropertyListenerBlock?
    private var keyMonitor: Any?
    private var lastMacKey = Date.distantPast   // last MacBook volume key press
    private(set) var outputName = ""
    private(set) var onAirPods = false
    private var volAddr = AudioObjectPropertyAddress(mSelector: kAudioHardwareServiceDeviceProperty_VirtualMainVolume,
                                                     mScope: kAudioDevicePropertyScopeOutput, mElement: kAudioObjectPropertyElementMain)
    private var defAddr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultOutputDevice,
                                                     mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)

    func start() {
        guard !enabled else { return }
        enabled = true
        let b: AudioObjectPropertyListenerBlock = { [weak self] _, _ in self?.attach() }
        devBlock = b
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &defAddr, .main, b)
        // MacBook volume keys arrive as system-defined media-key events (subtype 8).
        // Seeing one tells us the next volume change came from the keyboard, not the AirPods.
        keyMonitor = NSEvent.addGlobalMonitorForEvents(matching: .systemDefined) { [weak self] e in
            guard e.subtype.rawValue == 8 else { return }
            let code = (e.data1 & 0xFFFF0000) >> 16
            if code == 0 || code == 1 || code == 7 { self?.lastMacKey = Date() } // sound up / down / mute
        }
        attach()
        log("Volume knob on (AirPods volume only)")
    }

    func stop() {
        guard enabled else { return }
        enabled = false
        detach()
        if let b = devBlock { AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &defAddr, .main, b) }
        devBlock = nil
        if let m = keyMonitor { NSEvent.removeMonitor(m) }
        keyMonitor = nil
        log("Volume knob off")
    }

    private func detach() {
        if let b = volBlock, device != kAudioObjectUnknown { AudioObjectRemovePropertyListenerBlock(device, &volAddr, .main, b) }
        volBlock = nil
    }

    private func attach() {
        detach()
        var id = AudioObjectID(kAudioObjectUnknown), size = UInt32(MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &defAddr, 0, nil, &size, &id) == noErr else { return }
        device = id
        outputName = deviceName(id)
        // Only AirPods drive the dimmer. MacBook speakers, displays etc. keep normal volume.
        onAirPods = transport(id) == kAudioDeviceTransportTypeBluetooth && outputName.localizedCaseInsensitiveContains("AirPods")
        guard onAirPods else { log("Output is \(outputName): volume knob idle until AirPods are the output"); return }
        guard let v = volume() else { log("Output device has no adjustable volume"); return }
        // Hold the AirPods at a loud 80-85 % so the app's sounds are clearly heard,
        // while leaving headroom so volume-up swipes still register.
        anchor = min(max(v, 0.8), 0.85)
        if abs(anchor - v) > 0.001 { setVolume(anchor) }
        log("Volume knob listening on \(outputName)")
        let b: AudioObjectPropertyListenerBlock = { [weak self] _, _ in self?.changed() }
        volBlock = b
        AudioObjectAddPropertyListenerBlock(device, &volAddr, .main, b)
    }

    private func deviceName(_ id: AudioObjectID) -> String {
        var addr = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var name: Unmanaged<CFString>?, size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &name) == noErr, let n = name else { return "Unknown output" }
        return n.takeRetainedValue() as String
    }

    private func transport(_ id: AudioObjectID) -> UInt32 {
        var addr = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyTransportType, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var t: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
        return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &t) == noErr ? t : 0
    }

    private func volume() -> Float32? {
        var v: Float32 = 0, size = UInt32(MemoryLayout<Float32>.size)
        return AudioObjectGetPropertyData(device, &volAddr, 0, nil, &size, &v) == noErr ? v : nil
    }

    private func setVolume(_ v: Float32) {
        var val = v
        ignoreUntil = Date().addingTimeInterval(0.35)
        AudioObjectSetPropertyData(device, &volAddr, 0, nil, UInt32(MemoryLayout<Float32>.size), &val)
    }

    private func changed() {
        guard enabled, onAirPods, Date() > ignoreUntil else { return }
        // The key event can land just after the volume change, so decide a moment later.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in self?.decide() }
    }

    private func decide() {
        guard enabled, onAirPods, Date() > ignoreUntil, let v = volume() else { return }
        let delta = v - anchor
        guard abs(delta) > 0.01 else { return }
        if Date().timeIntervalSince(lastMacKey) < 0.6 {
            // MacBook volume key: a normal volume change. Keep it (within the range swipes still work in).
            anchor = min(max(v, 0.1), 0.9)
            if abs(anchor - v) > 0.001 { setVolume(anchor) }
            return
        }
        // AirPods stem swipe -> Wall Light brightness step; put the volume back.
        let steps = Int((delta / 0.0625).rounded()) == 0 ? (delta > 0 ? 1 : -1) : Int((delta / 0.0625).rounded())
        onStep?(steps)
        setVolume(anchor)
    }
}

// MARK: - AirPods battery (from macOS Bluetooth info)

final class BatteryWatcher {
    var onUpdate: ((String) -> Void)?
    private var timer: Timer?
    func start() {
        poll()
        timer = Timer.scheduledTimer(withTimeInterval: 45, repeats: true) { [weak self] _ in self?.poll() }
    }
    func poll() {
        DispatchQueue.global(qos: .utility).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/sbin/system_profiler")
            p.arguments = ["SPBluetoothDataType", "-json"]
            let pipe = Pipe(); p.standardOutput = pipe; p.standardError = FileHandle.nullDevice
            do { try p.run() } catch { return }
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let arr = root["SPBluetoothDataType"] as? [[String: Any]],
                  let connected = arr.first?["device_connected"] as? [[String: Any]] else { return }
            for dev in connected {
                for (name, v) in dev {
                    guard let info = v as? [String: Any], (info["device_vendorID"] as? String) == "0x004C",
                          info["device_batteryLevelLeft"] != nil || info["device_batteryLevelRight"] != nil else { continue }
                    func pct(_ k: String) -> String {
                        if let s = info[k] as? String, let n = Int(s.replacingOccurrences(of: "%", with: "")) { return String(n) }
                        return "null"
                    }
                    let safe = name.replacingOccurrences(of: "\\", with: "").replacingOccurrences(of: "\"", with: "")
                    let json = "{\"type\":\"battery\",\"name\":\"\(safe)\",\"left\":\(pct("device_batteryLevelLeft")),\"right\":\(pct("device_batteryLevelRight")),\"case\":\(pct("device_batteryLevelCase"))}"
                    DispatchQueue.main.async { self.onUpdate?(json) }
                    return
                }
            }
        }
    }
}

// MARK: - Menu bar app

final class AppDelegate: NSObject, NSApplicationDelegate {
    let server = MotionServer()
    let tracker = HeadTracker()
    let stem = StemControls()
    let knob = VolumeKnob()
    let battery = BatteryWatcher()
    var lastBattery: String?
    var knobItem = NSMenuItem(title: "AirPods volume → Wall Light brightness", action: nil, keyEquivalent: "")
    var stemItem = NSMenuItem(title: "AirPods stem presses", action: nil, keyEquivalent: "")
    var statusItem: NSStatusItem!
    var clients = 0
    var lastSend: TimeInterval = 0
    var statusLine = NSMenuItem(title: "AirPods: waiting…", action: nil, keyEquivalent: "")
    var clientLine = NSMenuItem(title: "UI clients: 0", action: nil, keyEquivalent: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        let menu = NSMenu()
        menu.addItem(statusLine)
        menu.addItem(clientLine)
        menu.addItem(.separator())
        stemItem.action = #selector(toggleStem)
        menu.addItem(stemItem)
        knobItem.action = #selector(toggleKnob)
        menu.addItem(knobItem)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Open Control Screen", action: #selector(openUI), keyEquivalent: "o"))
        menu.addItem(NSMenuItem(title: "Quit AirPods Home Bridge", action: #selector(quit), keyEquivalent: "q"))
        for item in menu.items { item.target = self }
        statusItem.menu = menu
        refreshTitle()

        server.onClientCount = { [weak self] n in
            self?.clients = n
            self?.refreshTitle()
        }
        do { try server.start(port: kPort) } catch { log("Could not start server: \(error)") }

        tracker.onConnection = { [weak self] _ in self?.pushStatus() }
        tracker.onMotion = { [weak self] m in self?.pushMotion(m) }
        tracker.start()

        stem.onPress = { [weak self] kind in
            self?.server.broadcast("{\"type\":\"press\",\"kind\":\"\(kind)\"}")
        }
        UserDefaults.standard.register(defaults: ["stemEnabled": true, "knobEnabled": true])
        if UserDefaults.standard.bool(forKey: "stemEnabled") { stem.start() }

        knob.onStep = { [weak self] steps in self?.server.broadcast("{\"type\":\"volume\",\"steps\":\(steps)}") }
        if UserDefaults.standard.bool(forKey: "knobEnabled") { knob.start() }

        battery.onUpdate = { [weak self] json in self?.lastBattery = json; self?.server.broadcast(json) }
        battery.start()

        server.onCommand = { [weak self] cmd in
            guard let self, let name = cmd["cmd"] as? String else { return }
            let on = cmd["on"] as? Bool ?? true
            if name == "stem" { if on { self.stem.start() } else { self.stem.stop() }; UserDefaults.standard.set(on, forKey: "stemEnabled") }
            if name == "volume" { if on { self.knob.start() } else { self.knob.stop() }; UserDefaults.standard.set(on, forKey: "knobEnabled") }
            if name == "battery" { self.battery.poll() }
            self.pushStatus()
        }
        refreshTitle()

        // Re-send status every 2 s so a freshly opened UI always knows the state.
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.pushStatus() }
        pushStatus()
    }

    func pushMotion(_ m: CMDeviceMotion) {
        let a = m.attitude, q = a.quaternion, r = m.rotationRate
        let json = String(format:
            "{\"type\":\"motion\",\"t\":%.4f,\"pitch\":%.5f,\"yaw\":%.5f,\"roll\":%.5f,\"q\":[%.5f,%.5f,%.5f,%.5f],\"rr\":[%.4f,%.4f,%.4f]}",
            m.timestamp, a.pitch, a.yaw, a.roll, q.x, q.y, q.z, q.w, r.x, r.y, r.z)
        server.broadcast(json)
    }

    func pushStatus() {
        let json = "{\"type\":\"status\",\"airpods\":\(tracker.connected),\"available\":\(tracker.available),\"auth\":\"\(tracker.authString)\",\"clients\":\(clients),\"stem\":\(stem.enabled),\"volume\":\(knob.enabled)}"
        server.broadcast(json, isStatus: true)
        if let b = lastBattery { server.broadcast(b) }
        refreshTitle()
    }

    func refreshTitle() {
        let dot = tracker.connected ? "●" : "○"
        statusItem?.button?.title = "🎧 \(dot)"
        statusLine.title = tracker.connected ? "AirPods: streaming head motion" : "AirPods: not connected (auth: \(tracker.authString))"
        clientLine.title = "UI clients: \(clients)"
        stemItem.state = stem.enabled ? .on : .off
        stemItem.title = "AirPods stem presses (1x toggle · 2x colour · 3x all off)"
        knobItem.state = knob.enabled ? .on : .off
    }

    @objc func toggleStem() {
        if stem.enabled { stem.stop() } else { stem.start() }
        UserDefaults.standard.set(stem.enabled, forKey: "stemEnabled")
        pushStatus()
    }

    @objc func toggleKnob() {
        if knob.enabled { knob.stop() } else { knob.start() }
        UserDefaults.standard.set(knob.enabled, forKey: "knobEnabled")
        pushStatus()
    }

    @objc func openUI() { NSWorkspace.shared.open(URL(string: "http://127.0.0.1:8080")!) }
    @objc func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
