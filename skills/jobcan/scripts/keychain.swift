import Foundation
import Security

let action = CommandLine.arguments[1]
var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: CommandLine.arguments[2],
    kSecAttrAccount as String: "jobcan"
]
switch action {
case "check":
    var chain: SecKeychain?
    var status: SecKeychainStatus = 0
    guard SecKeychainCopyDefault(&chain) == errSecSuccess,
          SecKeychainGetStatus(chain, &status) == errSecSuccess,
          status & UInt32(kSecUnlockStateStatus) != 0,
          status & UInt32(kSecWritePermStatus) != 0 else { exit(1) }
case "add":
    query[kSecValueData as String] = FileHandle.standardInput.readDataToEndOfFile()
    guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { exit(1) }
case "get":
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data else { exit(1) }
    FileHandle.standardOutput.write(data)
default:
    exit(1)
}
