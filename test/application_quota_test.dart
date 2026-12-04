import 'package:flutter_test/flutter_test.dart';
import 'package:loongpass/application_quota.dart';
import 'package:loongpass/credit_expiry_history.dart';
import 'package:loongpass/managed_app.dart';
import 'package:loongpass/plugin_accounts.dart';

void main() {
  final now = DateTime(2026, 12, 4, 9, 42);
  PluginAccount account(
    String key, {
    String? uid,
    String provider = 'workbuddy',
    num? balance,
    num? due,
    DateTime? at,
    bool active = true,
    DateTime? observed,
    Map<String, dynamic>? usage,
  }) => PluginAccount(
    key: key,
    active: active,
    models: [],
    facts: {
      'provider': provider,
      'uid': uid ?? key,
      'realm': 'cn',
      'registrationId': key,
    },
    queriedAt: observed ?? now,
    usage:
        usage ??
        {
          'windows': [
            if (balance != null || at != null)
              {
                if (balance != null) 'balance': balance,
                'unit': 'credits',
                if (at != null) 'runsOutAt': at.toIso8601String(),
                if (due != null) 'runsOut': due,
              },
          ],
        },
  );
  AccountExpiryRecord record(
    int date,
    num? issued,
    num? unused, {
    String provider = 'workbuddy',
    String unit = 'credits',
  }) => (
    provider: provider,
    account: 'synthetic',
    batch: CreditExpiryEvidence(
      DateTime(2026, 12, date),
      unit,
      issued: issued,
      unused: unused,
    ),
  );
  test('official identities, apps, and active windows bound the three absolute values', () {
    final q = ApplicationQuota(
      ManagedApp.workbuddy,
      [
        account('main', balance: 1860.5, at: DateTime(2026, 12, 16), due: 500),
        account(
          'same',
          uid: 'main',
          balance: 3800,
          observed: now.subtract(const Duration(hours: 1)),
        ),
        account('personal', balance: 500),
        account('expired', active: false, balance: 60),
        account('other', provider: 'minimax-code', balance: 9000),
      ],
      [
        record(-2, 400, 150),
        record(2, 600, 100),
        record(-5, 1500, 1500),
        record(5, 600, 0),
        record(3, 2000, 500, provider: 'minimax-code'),
      ],
      now,
    );
    expect(q.balances.length, 3);
    expect(q.confirmed, 2);
    expect(q.totals, {'credits': 2360.5});
    expect(q.week, isEmpty);
    expect(q.next.single.batch.at, DateTime(2026, 12, 16));
    expect(q.dueAmounts, {'credits': 500});
    expect(q.past.single.unused, 250);
    expect(q.settledCount, 2);
    expect(q.rates, '75%');
  });
  test('local seven-day boundaries include today and day six; zero and unknown stay distinct', () {
    final q = ApplicationQuota(
      ManagedApp.workbuddy,
      [
        account(
          'today',
          balance: 150,
          at: now.add(const Duration(seconds: 1)),
          due: 25.25,
        ),
        account(
          'end',
          balance: 600,
          at: DateTime(2026, 12, 10, 23, 59),
          due: 100,
        ),
        account('later', balance: 500, at: DateTime(2026, 12, 11), due: 500),
        account('unknown', at: DateTime(2026, 12, 8)),
      ],
      [record(2, null, 50)],
      now,
    );
    expect(q.week.length, 3);
    expect(q.dueAmounts, {'credits': 125.25});
    expect(q.rates, '待核实');
    final zero = ApplicationQuota(
      ManagedApp.workbuddy,
      [account('zero', balance: 0)],
      [record(1, 100, 100)],
      now,
    );
    expect(zero.totals, {'credits': 0});
    expect(zero.verifiedZero, isTrue);
    expect(zero.rates, '0%');
    expect(
      ApplicationQuota(
        ManagedApp.workbuddy,
        [account('unknown')],
        [record(1, 0, 0)],
        now,
      ).rates,
      '待核实',
    );
    expect(
      ApplicationQuota(
        ManagedApp.workbuddy,
        [account('main')],
        [record(1, 100, 0)],
        now,
      ).rates,
      '100%',
    );
  });
  test(
    'independent units are never pooled and key-scoped use is not a wallet',
    () {
      final a = account(
        'wallet',
        provider: 'bailucode',
        usage: {
          'balance': 259.5,
          'unit': '编码 Credits',
          'windows': [
            {'name': '白鹿编码', 'balance': 259.5, 'unit': '编码 Credits'},
            {'name': '通用 API', 'balance': 38000, 'unit': 'tokens'},
          ],
        },
      );
      expect(applicationBalances(a, now), {
        '编码 Credits': 259.5,
        'tokens': 38000,
      });
      expect(
        applicationBalances(
          account('key', provider: 'qiniu', balance: 84000),
          now,
        ),
        isEmpty,
      );
    },
  );
}
