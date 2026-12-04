import 'account_amount.dart';
import 'account_table_entry.dart' show accountPoints;
import 'credit_expiry_history.dart';
import 'credit_timeline.dart';
import 'managed_app.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'zcode_rewards.dart';

String quotaAmount(num amount, String unit) => groupAccountAmount(
  '${accountPoints(amount)} ${unit == 'credits' ? 'Credits' : unit}',
);

Map<String, num?> namedWallets(PluginAccount account, Iterable<String> names) {
  final windows = (account.usage?['windows'] as List? ?? const [])
      .whereType<Map>();
  return {
    for (final name in names)
      name: pluginWindowRemaining(
        windows.where((w) => w['name'] == name).singleOrNull ?? const {},
      ),
  };
}

/// Only add disjoint wallets, in their original unit. Model windows, percentages
/// and key usage are not account balances.
Map<String, num> applicationBalances(PluginAccount a, DateTime now) {
  if (!a.active ||
      a.error == 'authorization_required' ||
      a.usage?['signIn'] == 'expired')
    return {};
  if (a.provider == 'qiniu') return {};
  if (a.provider == 'zcode') {
    final reward = a.facts['reward'];
    final current = a.usesZcodeRewardExpiry && reward is Map
        ? [
            for (final b in zcodeBuckets(reward))
              if (zcodeTime(b.expiresAt)?.isAfter(now) != false)
                (
                  unit: b.unit,
                  value: b.remaining,
                  identity: (
                    b.instance,
                    b.planId,
                    b.label,
                    b.periodStart,
                    b.expiresAt,
                    b.unit,
                  ),
                ),
          ]
        : [
            for (final b in a.creditExpiriesAt(now))
              (
                unit: b.amount?.unit ?? b.reportedUnit ?? '',
                value: b.amount?.amount,
                identity: (b.at, b.sourceId, b.amount?.unit ?? b.reportedUnit),
              ),
          ];
    final sums = <String, num>{}, unknown = <String>{}, seen = <Object>{};
    for (final b in current) {
      if (b.unit.isEmpty || b.unit == '单位未知') continue;
      if (b.value == null || !seen.add(b.identity)) {
        unknown.add(b.unit);
        continue;
      }
      sums.update(b.unit, (n) => n + b.value!, ifAbsent: () => b.value!);
    }
    sums.removeWhere((unit, _) => unknown.contains(unit));
    return sums;
  }
  if (a.provider == 'bailucode' || a.provider == 'astudio') {
    final result = <String, num>{};
    final windows = (a.usage?['windows'] as List? ?? const []).whereType<Map>();
    if (a.provider == 'astudio') {
      final both = namedWallets(a, ['通用积分', '星火积分']);
      if (both.values.every((n) => n != null))
        result['积分'] = both.values.whereType<num>().fold<num>(
          0,
          (s, n) => s + n,
        );
    } else {
      for (final unit in ['编码 Credits', 'tokens']) {
        final w = windows.where((w) => w['unit'] == unit).singleOrNull;
        final n = w == null ? null : pluginWindowRemaining(w);
        if (n != null) result[unit] = n;
      }
    }
    return result;
  }
  final balance = a.creditBalance;
  return balance == null ? {} : {balance.unit: balance.amount};
}

String quotaPercent(double? ratio) => ratio == null
    ? '待核实'
    : '${accountPoints(num.parse((ratio * 100).toStringAsFixed(2)))}%';

class ApplicationQuota {
  ApplicationQuota(
    this.app,
    Iterable<PluginAccount> accounts,
    Iterable<AccountExpiryRecord> history,
    this.now,
  ) {
    final owners = <String, PluginAccount>{};
    for (final account in accounts.where(
      (a) => app.nativeProviders.contains(a.provider),
    )) {
      final owner = creditHistoryOwner(account.facts);
      final previous = owners[owner];
      if (previous == null ||
          (!previous.active && account.active) ||
          (previous.active == account.active &&
              (account.balanceObservedAt?.millisecondsSinceEpoch ?? -1) >
                  (previous.balanceObservedAt?.millisecondsSinceEpoch ?? -1)))
        owners[owner] = account;
    }
    balances.addEntries(
      owners.values.map((a) => MapEntry(a, applicationBalances(a, now))),
    );
    final lastDay = DateTime(now.year, now.month, now.day + 7);
    for (final a in owners.values) {
      for (final b in a.creditExpiriesAt(now)) {
        if (!b.end.isAfter(now) || b.amount?.amount == 0) continue;
        final line = (account: a, batch: b);
        future.add(line);
        if (b.at.isBefore(lastDay)) week.add(line);
      }
    }
    future.sort((a, b) => a.batch.at.compareTo(b.batch.at));
    week.sort((a, b) => a.batch.at.compareTo(b.batch.at));
    final byUnit = <String, List<AccountExpiryRecord>>{};
    final start = DateTime(now.year, now.month, now.day - 6);
    for (final r in history) {
      if (!app.nativeProviders.contains(r.provider) ||
          r.batch.at.isBefore(start) ||
          r.batch.end.isAfter(now))
        continue;
      byUnit.putIfAbsent(r.batch.unit, () => []).add(r);
    }
    for (final group in byUnit.entries) {
      past.add(
        CreditSourceTotals((
          provider: group.value.first.provider,
          unit: group.key,
        ), group.value),
      );
    }
  }
  final ManagedApp app;
  final DateTime now;
  final balances = <PluginAccount, Map<String, num>>{};
  final future = <({PluginAccount account, PluginCreditExpiry batch})>[];
  final week = <({PluginAccount account, PluginCreditExpiry batch})>[];
  final past = <CreditSourceTotals>[];
  bool get show =>
      balances.isNotEmpty &&
      app != ManagedApp.codex &&
      (app != ManagedApp.qiniu || future.isNotEmpty || past.isNotEmpty);
  Map<String, num> get totals {
    final result = <String, num>{};
    for (final wallet in balances.values) {
      for (final e in wallet.entries) {
        result.update(e.key, (v) => v + e.value, ifAbsent: () => e.value);
      }
    }
    return result;
  }

  int get confirmed => balances.values.where((m) => m.isNotEmpty).length;
  bool get partial =>
      totals.isEmpty ||
      totals.keys.any((u) => balances.values.any((m) => !m.containsKey(u)));
  List<({PluginAccount account, PluginCreditExpiry batch})> get next {
    if (week.isNotEmpty) return week;
    if (future.isEmpty) return [];
    final first = future.first.batch.at;
    return future
        .where(
          (r) =>
              r.batch.at.year == first.year &&
              r.batch.at.month == first.month &&
              r.batch.at.day == first.day,
        )
        .toList();
  }

  String get dueLabel =>
      week.isEmpty && future.isNotEmpty ? '最近已知到期' : '7 天内已知到期';
  Map<String, num> get dueAmounts {
    final values = <String, num>{};
    for (final r in next) {
      final b = r.batch.amount;
      if (b != null)
        values.update(b.unit, (n) => n + b.amount, ifAbsent: () => b.amount);
    }
    return values;
  }

  bool get verifiedZero =>
      future.isEmpty &&
      !partial &&
      balances.isNotEmpty &&
      balances.values.every(
        (m) => m.isNotEmpty && m.values.every((v) => v == 0),
      );
  String get balanceLabel =>
      '${partial ? '已知' : ''}${app == ManagedApp.zcode ? '赠额余额' : '可用余额'}';
  int get settledCount => past.fold(0, (n, g) => n + g.settled.length);
  String get rates => past.isEmpty
      ? '待核实'
      : past
            .map(
              (group) =>
                  '${past.length > 1 ? '${group.source.unit} ' : ''}${quotaPercent(group.utilization)}',
            )
            .join(' · ');
}
