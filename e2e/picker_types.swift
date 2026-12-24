// Which files Apple's Files window lets people choose, for the types the app asks for: asked of iOS itself. run.sh builds this
// for the simulator and runs it on the simulated iPhone.
//   picker_types <types asked for> <file kinds that must be free> [<file kinds only reported>] [<Apple types of "Open in">]
// Lists with commas and no spaces. Exit 1 when a kind that must be free is greyed out.
import Foundation
import UniformTypeIdentifiers

func list(_ n: Int) -> [String] {
  CommandLine.arguments.count > n ? CommandLine.arguments[n].split(separator: ",").map(String.init) : []
}

// As expo-file-system turns the names it is given into Apple's types (ios/FilePickingUtils.swift: toUTType, createFilePicker).
var asked: [UTType] = []
for name in list(1) {
  if name == "*/*" {
    asked.append(UTType.item)
  } else if name == "audio/*" {
    asked.append(UTType.audio)
  } else if name == "video/*" {
    asked.append(UTType.movie)
  } else if let type = UTType(mimeType: name) {
    asked.append(type)
  }
}
if asked.isEmpty { asked = [UTType.item] }
print("Asked for \(list(1).joined(separator: ", ")): to iOS that is \(asked.map { $0.identifier + ($0.isDynamic ? " (made up)" : "") }.joined(separator: ", "))")

func free(_ kind: String, in types: [UTType]) -> Bool {
  guard let file = UTType(filenameExtension: kind) else { return false }
  return types.contains { file.conforms(to: $0) }
}

var greyed: [String] = []
for (must, kinds) in [(true, list(2)), (false, list(3))] {
  for kind in kinds {
    let type = UTType(filenameExtension: kind)
    let can = free(kind, in: asked)
    if must && !can { greyed.append(kind) }
    print("  .\(kind): \(can ? "can be chosen" : "GREYED OUT")\(must ? "" : " (not a kind the app plays)"); iOS calls it \(type?.identifier ?? "nothing")\(type?.isDynamic == true ? " (made up)" : ""), \(type?.preferredMIMEType ?? "no MIME type")")
  }
}
let opens = list(4).compactMap { UTType($0) }
if !opens.isEmpty {
  let without = list(2).filter { !free($0, in: opens) }
  print("\"Open in Spokeshelf\" in other apps: \(without.isEmpty ? "offered for every kind the app plays" : "NOT offered for \(without.joined(separator: ", "))")")
}
if list(2).isEmpty { print("no file kinds to check"); exit(1) }
if !greyed.isEmpty { print("GREYED OUT though the app plays it: \(greyed.joined(separator: ", "))"); exit(1) }
