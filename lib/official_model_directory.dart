import 'dart:convert';

import 'package:cryptography/cryptography.dart';

import 'model_directory_seed.g.dart';

const modelDirectoryPublicKey = 'QeO-eHWLYraYSTj1t0LpgMSB4QD7x3ZWbiazweUINl8';
final modelDirectoryEndpoint = Uri.https(
  'loongpass.com',
  '/catalog/v1/models.json',
);

Future<OfficialModelDirectory> verifyModelDirectory(
  List<int> document,
  String signature, {
  String publicKey = modelDirectoryPublicKey,
}) async {
  final proof = base64.decode(signature.trim());
  if (proof.length != 64 ||
      !await Ed25519().verify(
        document,
        signature: Signature(
          proof,
          publicKey: SimplePublicKey(
            base64Url.decode(base64Url.normalize(publicKey)),
            type: KeyPairType.ed25519,
          ),
        ),
      ))
    throw const FormatException('Invalid model directory signature');
  return OfficialModelDirectory.parse(utf8.decode(document));
}

/// Publisher IDs and verified native aliases. Account entitlements belong to
/// the provider, and never come from this public directory.
class OfficialModelDirectory {
  OfficialModelDirectory._(this.revision, this._names, this._aliases);

  static final bundled = parse(bundledModelDirectoryJson);
  final int revision;
  final Map<String, String> _names;
  final Map<String, Map<String, String>> _aliases;
  static final _id = RegExp(r'^[A-Za-z0-9][A-Za-z0-9./_-]{0,127}$');

  static String _key(String value) =>
      value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');

  String? resolve(String value, {String? provider}) {
    final key = _key(value);
    return _names[key] ?? _aliases[provider]?[key] ?? _aliases['*']?[key];
  }

  static OfficialModelDirectory parse(String json) {
    final data = jsonDecode(json);
    if (data is! Map ||
        data['schemaVersion'] != 1 ||
        data['revision'] is! int ||
        (data['revision'] as int) < 1 ||
        data['publishers'] is! Map ||
        data['aliases'] is! Map) {
      throw const FormatException('Invalid model directory');
    }
    final names = <String, String>{};
    final ids = <String>{};
    for (final entry in (data['publishers'] as Map).entries) {
      final group = entry.value;
      if (entry.key is! String ||
          !_id.hasMatch(entry.key) ||
          group is! Map ||
          group['source'] is! String ||
          Uri.tryParse(group['source'])?.scheme != 'https' ||
          group['models'] is! List ||
          (group['models'] as List).isEmpty) {
        throw const FormatException('Invalid model publisher');
      }
      for (final id in group['models']) {
        if (id is! String || !_id.hasMatch(id) || names.containsKey(_key(id))) {
          throw const FormatException('Invalid or ambiguous model ID');
        }
        ids.add(id);
        names[_key(id)] = id;
      }
    }
    if (names.isEmpty) throw const FormatException('Empty model directory');
    final aliases = <String, Map<String, String>>{};
    for (final scope in (data['aliases'] as Map).entries) {
      if (scope.key is! String ||
          (scope.key != '*' && !_id.hasMatch(scope.key)) ||
          scope.value is! Map)
        throw const FormatException('Invalid alias scope');
      final scoped = <String, String>{};
      for (final entry in (scope.value as Map).entries) {
        final alias = entry.key;
        if (alias is! String ||
            !_id.hasMatch(alias) ||
            !ids.contains(entry.value) ||
            names.containsKey(_key(alias)) ||
            scoped.containsKey(_key(alias))) {
          throw const FormatException('Invalid model alias');
        }
        scoped[_key(alias)] = entry.value as String;
      }
      aliases[scope.key as String] = scoped;
    }
    return OfficialModelDirectory._(data['revision'] as int, names, aliases);
  }
}
