import Foundation
import Security

let args = CommandLine.arguments
guard args.count == 3 else { exit(1) }
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: args[2],
    kSecAttrAccount as String: "moneytree"
]
if args[1] == "read" {
    var lookup = query
    lookup[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess,
          let data = result as? Data else { exit(1) }
    FileHandle.standardOutput.write(data)
} else if args[1] == "write" {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty else { exit(1) }
    let changes = [kSecValueData as String: data]
    let status = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
    if status == errSecItemNotFound {
        var item = query
        item[kSecValueData as String] = data
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { exit(1) }
    } else if status != errSecSuccess { exit(1) }
} else { exit(1) }
