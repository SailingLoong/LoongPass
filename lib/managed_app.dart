/// Stable identity and presentation metadata, independent of sidebar ordering.
/// Native provider membership is declared once with each product entry.
class ManagedApp {
  const ManagedApp._(
    this.name,
    this.label,
    this.region,
    this.regionCode, {
    String? iconName,
    String? navigationLabel,
    this.nativeProviders = const {},
  }) : _iconName = iconName,
       navigationLabel = navigationLabel ?? label;
  static const zcode = ManagedApp._(
    'zcode',
    'ZCode',
    '智谱 BigModel',
    'CN',
    nativeProviders: {'zcode'},
  );
  static const qoderCn = ManagedApp._(
    'qoderCn',
    'Qoder CN',
    '国内版',
    'CN',
    iconName: 'qoder',
    navigationLabel: 'Qoder',
    nativeProviders: {'qoder-cn'},
  );
  static const qoder = ManagedApp._(
    'qoder',
    'Qoder',
    '海外版',
    'GL',
    nativeProviders: {'qoder'},
  );
  static const minimaxCn = ManagedApp._(
    'minimaxCn',
    'MiniMax CN',
    '国内版',
    'CN',
    iconName: 'minimax',
    navigationLabel: 'MiniMax',
    nativeProviders: {'minimax-code'},
  );
  static const minimax = ManagedApp._(
    'minimax',
    'MiniMax',
    '海外版',
    'GL',
    nativeProviders: {'minimax-code-global'},
  );
  static const workbuddy = ManagedApp._(
    'workbuddy',
    'WorkBuddy',
    '国内版',
    'CN',
    nativeProviders: {'workbuddy'},
  );
  static const traeCn = ManagedApp._(
    'traeCn',
    'TRAE CN',
    '国内版',
    'CN',
    iconName: 'trae',
    navigationLabel: 'TRAE',
    nativeProviders: {'trae-cn'},
  );
  static const loomy = ManagedApp._(
    'loomy',
    'Loomy',
    '国内版',
    'CN',
    nativeProviders: {'loomy'},
  );
  static const codex = ManagedApp._('codex', 'Codex', '官方账号', 'GL');
  static const astudio = ManagedApp._(
    'astudio',
    '讯飞 AStudio',
    '国内版',
    'CN',
    nativeProviders: {'astudio'},
  );
  static const dumate = ManagedApp._(
    'dumate',
    '百度搭子',
    '国内版',
    'CN',
    nativeProviders: {'dumate'},
  );
  static const lingxi = ManagedApp._(
    'lingxi',
    'WPS 灵犀',
    '国内版',
    'CN',
    nativeProviders: {'wps-lingxi'},
  );
  static const codely = ManagedApp._(
    'codely',
    'Codely 团结引擎',
    '国内版',
    'CN',
    navigationLabel: 'Codely',
    nativeProviders: {'codely'},
  );
  static const monkeycode = ManagedApp._(
    'monkeycode',
    'MonkeyCode',
    '国内版',
    'CN',
    nativeProviders: {'monkeycode'},
  );
  static const monkeycodeGlobal = ManagedApp._(
    'monkeycodeGlobal',
    'MonkeyCode 国际版',
    '海外版',
    'GL',
    iconName: 'monkeycode',
    navigationLabel: 'MonkeyCode',
    nativeProviders: {'monkeycode-global'},
  );
  static const bailu = ManagedApp._(
    'bailu',
    '白鹿编码',
    '国内版',
    'CN',
    nativeProviders: {'bailucode'},
  );
  static const codearts = ManagedApp._(
    'codearts',
    '华为云码道',
    '国内版',
    'CN',
    nativeProviders: {'codearts'},
  );
  static const quwork = ManagedApp._(
    'quwork',
    'QuWork',
    '国内版',
    'CN',
    nativeProviders: {'quwork'},
  );
  static const qiniu = ManagedApp._(
    'qiniu',
    '七牛云',
    'Conatus Free',
    'CN',
    nativeProviders: {'qiniu'},
  );
  static final values = List<ManagedApp>.unmodifiable([
    zcode,
    qoderCn,
    qoder,
    minimaxCn,
    minimax,
    workbuddy,
    traeCn,
    loomy,
    codex,
    astudio,
    dumate,
    lingxi,
    codely,
    monkeycode,
    monkeycodeGlobal,
    bailu,
    codearts,
    quwork,
    qiniu,
  ]);
  static ManagedApp? forProvider(String provider) =>
      values.where((app) => app.nativeProviders.contains(provider)).firstOrNull;

  final String name, label, navigationLabel, region, regionCode;
  final Set<String> nativeProviders;
  final String? _iconName;
  String get iconAsset => 'assets/app_icons/${_iconName ?? name}.png';
  int get index => values.indexOf(this);
}
