import 'plugin_accounts.dart';

typedef AppModelAccess = ({String summary, String detail});

AppModelAccess appModelAccess(
  Set<String> providerIds,
  Iterable<PluginAccount> accounts, {
  required bool catalogReady,
  bool catalogFailed = false,
  bool hasDirectory = false,
  Set<AccountRegistration> disabled = const {},
}) {
  AppModelAccess message(String summary, String detail) =>
      (summary: summary, detail: detail);
  final members = accounts
      .where((a) => providerIds.contains(a.provider))
      .toList();
  final signedIn = members.where((a) => !a.authorizationRequired);
  if (members.isNotEmpty && signedIn.isEmpty) {
    return message('需要重新授权', '账号的模型授权已失效，请在账号页重新授权。');
  }
  if (disabled.isNotEmpty &&
      signedIn.isNotEmpty &&
      signedIn.every((a) => disabled.contains(a.registration))) {
    return message('未启用模型调用', '在账号详情的「模型权限」中启用模型调用。');
  }
  if (catalogFailed || signedIn.any((a) => a.error == 'catalog_unavailable')) {
    return message('模型目录读取失败', '上次读取模型目录失败，可在账号页刷新账号与额度后重试。');
  }
  if (!catalogReady || signedIn.any((a) => !a.catalogObserved)) {
    return message('正在读取模型目录', '正在核对已授权账号的模型目录。');
  }
  if (members.isEmpty) return message('等待添加账号', '添加账号后可查看该应用提供的型号。');
  if (hasDirectory) return message('暂无可用模型', '请核对应用开放的模型及适用额度。');
  if (signedIn.any((a) => a.models.isNotEmpty)) {
    return message('型号尚未匹配', '来源返回了型号，目前没有匹配到可发布的官方模型 ID。');
  }
  return message('账号未返回可开放的型号', '本次核对中，已保存的账号没有返回可开放的型号。');
}
