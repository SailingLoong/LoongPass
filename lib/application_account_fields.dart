import 'account_table_entry.dart';
import 'application_quota.dart';
import 'claim_receipt.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'plugin_model_catalog.dart';

Map<String, ApplicationField> applicationAccountFields(
  PluginAccount a, {
  required DateTime now,
  required Iterable<PluginModel> availableModels,
  required bool giftOnly,
  required String funding,
  required String rewardStatus,
  required ClaimReceipt? receipt,
}) {
  ApplicationField cell(String value, [String? note]) =>
      (value: value, note: note);
  final windows = (a.usage?['windows'] as List? ?? const []).whereType<Map>();
  final wallets = applicationBalances(a, now);
  final balance = cell(
    wallets.isEmpty
        ? '未知'
        : wallets.entries.map((e) => quotaAmount(e.value, e.key)).join(' · '),
  );
  ApplicationField named(String name) {
    final win = windows.where((w) => w['name'] == name).singleOrNull;
    final b = win == null ? null : pluginWindowBalance(win);
    return cell(b == null ? '未知' : quotaAmount(b.amount, b.unit));
  }

  final batches = a.creditExpiriesAt(now);
  final next = nextPluginCreditExpiry(batches);
  final expiry = cell(
    next == null ? '未知' : '${next.at.month} 月 ${next.at.day} 日',
    next == null
        ? null
        : next.amount == null
        ? '金额未知'
        : '${quotaAmount(next.amount!.amount, next.amount!.unit)} 到期',
  );
  final ids = availableModels.map((m) => m.id).toList();
  final model = cell(
    ids.firstOrNull ?? (a.catalogObserved ? '暂无可用模型' : '待核对'),
    ids.length > 1 ? '另有 ${ids.length - 1} 个模型' : null,
  );
  final today = accountDate(now);
  final when = receipt?.confirmedAt ?? receipt?.observedAt;
  final month = a.provider == 'codely';
  final day = receipt?.day ?? (when == null ? null : accountDate(when));
  final current =
      day != null &&
      (month ? day.startsWith(today.substring(0, 7)) : day == today);
  final last = a.facts['reward'] as Map?;
  final observedDay =
      last?['day'] ?? last?['scope']?.toString().split('/').last;
  final samePeriod =
      observedDay is String &&
      (month
          ? observedDay.startsWith(today.substring(0, 7))
          : observedDay == today);
  final reward = cell(
    current
        ? '已领取'
        : !samePeriod &&
              {
                'claimed',
                'done',
                'observedClaimed',
                'claimable',
              }.contains(last?['status'])
        ? '待核对'
        : rewardStatus,
    current
        ? receipt?.quantity
        : day != null
        ? '上次 $day'
        : null,
  );
  switch (a.provider) {
    case 'zcode':
      final plan = windows
          .where(
            (w) =>
                w['runsOutAt'] == null &&
                w['aside'] != true &&
                w['walletScope'] == 'account',
          )
          .toList();
      final personal = plan.firstWhere(
        (w) =>
            w['used'] is num &&
            (w['used'] > 0 ||
                (w['limit'] is num && w['limit'] > 0 && w['amount'] is num)),
        orElse: () => const {},
      );
      final used = personal['used'];
      return {
        '活动赠额剩余': cell(
          balance.value,
          next == null ? null : expiry.value + '到期',
        ),
        '个人套餐': used is num && used.isFinite && used >= 0 && used <= 100
            ? cell(
                '${accountPoints(100 - used)}%',
                personal['name']?.toString(),
              )
            : cell('未知'),
        '调用范围': !a.usesZcodePlanKey && (giftOnly || a.zcodeGiftOnly)
            ? cell('仅用赠送')
            : cell(a.usesZcodePlanKey ? '个人套餐' : '赠送优先', funding),
      };
    case 'codex':
      return {};
    case 'wps-lingxi':
      return {'智点余额': balance, '今日任务': reward};
    case 'astudio':
      return {'通用积分': named('通用积分'), '星火积分': named('星火积分'), '今日登录奖励': reward};
    case 'dumate':
      return {'可用积分': balance, '今日登录奖励': reward};
    case 'codely':
      return {'可用算力积分': balance, '本月任务': reward};
    case 'monkeycode':
    case 'monkeycode-global':
      return {'钱包余额': balance, '今日任务': reward};
    case 'bailucode':
      return {
        '编码钱包': named('白鹿编码'),
        'API 钱包': named('通用 API'),
        '今日编码任务': reward,
      };
    case 'codearts':
      return {'可用积分': balance, '当日权益': reward};
    case 'quwork':
      return {'限时积分': named('限时积分'), '永久积分': named('永久积分'), '今日任务': reward};
    case 'meoo':
      return {'可用积分': balance, '登录赠送': named('登录赠送'), '今日登录奖励': reward};
    case 'loomy':
      return {'今日赠送池': named('每日赠送积分'), '永久积分': named('永久积分'), '可用模型': model};
    case 'qiniu':
      final usage = windows
          .map((w) => w['display'])
          .whereType<String>()
          .join(' · ');
      return {
        '本密钥今日用量': cell(usage.isEmpty ? '未知' : usage),
        '账号剩余额度': cell('未知', '账号密钥共享额度'),
        '可用模型': model,
      };
    case 'trae-cn':
      return {
        '积分余额': balance,
        '最近到期': expiry,
        '账号状态': cell(
          !a.active || a.error == 'authorization_required' ? '需要重新授权' : '已保存授权',
        ),
      };
    default:
      return {'剩余额度': balance, '额度到期': expiry, '可用模型': model};
  }
}
