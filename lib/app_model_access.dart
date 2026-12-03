import 'plugin_accounts.dart';

typedef ModelCredentialMethod = ({String provider, int method});
typedef AppModelAccess = ({
  String summary,
  String detail,
  ModelCredentialMethod? credential,
  Uri? guide,
});

/// Describes an empty official-model directory using the native plugin and the
/// authorization actually saved for this regional app.
AppModelAccess appModelAccess(
  Set<String> providerIds,
  Map<String, Map<String, dynamic>> providers,
  Iterable<PluginAccount> accounts, {
  required bool catalogReady,
  bool catalogFailed = false,
}) {
  AppModelAccess message(
    String summary,
    String detail, [
    ModelCredentialMethod? credential,
    Uri? guide,
  ]) =>
      (summary: summary, detail: detail, credential: credential, guide: guide);
  final members = accounts
      .where((a) => providerIds.contains(a.provider))
      .toList();
  for (final id in providerIds) {
    final provider = providers[id];
    final access = provider?['modelAccess'];
    if (access is! Map) continue;
    switch (access['type']) {
      case 'wallet':
        return message('仅账号与积分', '此接入用于查看账号、积分和辅助签到。');
      case 'external':
        final uri = Uri.tryParse(access['url'] as String? ?? '');
        return message(
          '上游插件另行提供模型',
          '此接入管理账号与积分。模型调用可在 Magpie 的 ${access['plugin']} 中单独连接。',
          null,
          uri != null &&
                  uri.scheme == 'https' &&
                  uri.host.isNotEmpty &&
                  uri.userInfo.isEmpty
              ? uri
              : null,
        );
      case 'credential':
        final index = access['method'];
        final methods = provider?['methods'];
        final slots = provider?['accounts'] as List? ?? const [];
        final authorized = slots.whereType<Map>().any(
          (slot) =>
              slot['type'] == 'api' &&
              members.any((a) => a.active && a.key == slot['key']),
        );
        if (!authorized &&
            index is int &&
            methods is List &&
            index >= 0 &&
            index < methods.length) {
          final method = methods[index];
          if (method is Map && method['type'] == 'api') {
            return message('需要模型凭据', '添加${method['label']}后，可读取该凭据开放的型号。', (
              provider: id,
              method: index,
            ));
          }
        }
    }
  }
  if (members.any((a) => a.error == 'authorization_required')) {
    return message('需要重新授权', '账号的模型授权已失效，请在账号页重新授权。');
  }
  if (catalogFailed || members.any((a) => a.error == 'catalog_unavailable')) {
    return message('模型目录读取失败', '上次读取模型目录失败，可在账号页刷新账号与额度后重试。');
  }
  if (!catalogReady) return message('正在读取模型目录', '正在核对已授权账号的模型目录。');
  if (members.isEmpty) return message('等待添加账号', '添加账号后可查看该应用提供的型号。');
  if (members.any((a) => a.models.isNotEmpty)) {
    return message('型号尚未匹配', '来源返回了型号，目前没有匹配到可发布的官方模型 ID。');
  }
  return message('账号未返回可开放的型号', '本次核对中，已保存的账号没有返回可开放的型号。');
}
