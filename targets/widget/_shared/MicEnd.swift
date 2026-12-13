import Foundation

/// When the widget's mic closes by itself. The same rule as the app's own mic
/// (lib/micEnd.ts, which says why each number is what it is), less the words on
/// screen: the widget has none. lib/micEndSwift.test.ts plays the same sounds to
/// both and compares, so change the two together.
///
/// A fixed level cannot tell a voice from a room. So a voice is judged against
/// the room (`floor`) and the talker's own level (`peak`), both learned from the clip.
struct MicEnd {
  enum Verdict: String { case listening, done, noSpeech = "no_speech" }

  static let overFloorDb = 10.0
  static let minVoiceDb = -50.0
  static let maxVoiceDb = -14.0
  static let towardPeak = 0.5
  static let floorRisePerSec = 1.5
  static let peakFallPerSec = 1.0
  static let peakAttack = 0.3
  static let holdOf = 4
  static let holdMin = 3
  static let minVoicedMs = 300.0
  static let quietMs = 2500.0
  static let resumeMs = 250.0
  static let loudRoomDb = -35.0
  static let noSpeechMs = 8000.0
  static let meterGapMs = 500.0
  private static let noReadingDb = -100.0

  private(set) var voicedMs = 0.0
  private var heardMs = 0.0
  private var gapMs = 0.0
  private var quiet = 0.0
  private var floor: Double?
  private var peak: Double?
  private var recent: [Bool] = []

  var spoke: Bool { voicedMs >= Self.minVoicedMs }

  mutating func step(db reading: Double, ms: Double) -> Verdict {
    let db = reading.isFinite && reading > Self.noReadingDb ? reading : nil
    let sec = ms / 1000
    var voice = false
    if let db {
      let room = floor.map { db < $0 ? db : min(db, $0 + Self.floorRisePerSec * sec) } ?? db
      floor = room
      let overRoom = max(Self.minVoiceDb, min(Self.maxVoiceDb, room + Self.overFloorDb))
      let overTalker = peak.map { room + ($0 - room) * Self.towardPeak } ?? -.infinity
      let loud = db >= max(overRoom, overTalker)
      recent = Array((recent + [loud]).suffix(Self.holdOf))
      if let p = peak { peak = p - Self.peakFallPerSec * sec }
      if loud { peak = peak.map { db > $0 ? $0 + (db - $0) * Self.peakAttack : $0 } ?? db }
      voice = recent.filter { $0 }.count >= Self.holdMin
    }
    gapMs = db == nil ? gapMs + ms : 0
    if gapMs <= Self.meterGapMs { heardMs += ms }
    if voice { voicedMs += ms }
    quiet = voice ? 0 : quiet + (reading.isFinite ? ms : 0)
    return verdict
  }

  private var verdict: Verdict {
    guard let floor else { return .listening } // The meter never worked: the tap ends it.
    if !spoke {
      let starting = gapMs > 0 || recent.contains(true)
      return heardMs >= Self.noSpeechMs && floor < Self.loudRoomDb && !starting ? .noSpeech : .listening
    }
    let starting = gapMs == 0 && recent.suffix(2).contains(true)
    return quiet >= Self.quietMs && !(starting && quiet < Self.quietMs + Self.resumeMs) ? .done : .listening
  }
}
