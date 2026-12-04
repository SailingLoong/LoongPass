import { accountPlugin } from './account-plugin.mjs'
import { codearts } from './codearts.mjs'
import { astudio } from './astudio.mjs'
import { dumate } from './dumate.mjs'
import { monkeycode } from './monkeycode.mjs'
import { bailu } from './bailu.mjs'
import { quwork } from './quwork.mjs'
import { lingxi } from './lingxi.mjs'
import { meoo } from './meoo.mjs'
import { withModelAccess } from './model-access.mjs'
export { codelyPlugin } from './codely.mjs'
export { qiniuPlugin } from './qiniu.mjs'

export const AStudio = host => withModelAccess(accountPlugin({ id: 'astudio', name: '讯飞 AStudio',
  login: 'https://agent.xfyun.cn/studio-credits', origins: ['https://agent.xfyun.cn'],
  readPath: '/xingchen-studio/membership/me', adapter: astudio }, host), 'astudio')
export const DuMate = host => accountPlugin({ id: 'dumate', name: '百度搭子',
  login: 'https://login.bce.baidu.com/?from=oa_dumate&redirect=https%3A%2F%2Fconsole.bce.baidu.com%2F',
  origins: ['https://console.bce.baidu.com'], readPath: '/api/dumate/user/info', adapter: dumate }, host)
export const Lingxi = host => accountPlugin({ id: 'wps-lingxi', name: 'WPS 灵犀',
  login: 'https://lingxi.wps.cn/', origins: ['https://lingxi.wps.cn', 'https://lingxi.kdocs.cn'],
  readPath: '/api/public/v1/account/profile', adapter: lingxi }, host)


function monkeyAccount(host, id, origin) {
  return accountPlugin({ id, name: id === 'monkeycode' ? 'MonkeyCode 国内版' : 'MonkeyCode 国际版',
    login: origin + '/', origins: [origin], readPath: '/api/v1/users/status', verificationPage: '/',
    modelAccess: { type: 'external', plugin: 'Providers Hub', url: 'https://github.com/Gyl1219/magpie-providers-hub' }, adapter: monkeycode }, host)
}
export const MonkeyCode = host => monkeyAccount(host, 'monkeycode', 'https://monkeycode-ai.com')
export const MonkeyCodeGlobal = host => monkeyAccount(host, 'monkeycode-global', 'https://monkeycode-ai.net')
export const Bailu = host => withModelAccess(accountPlugin({ id: 'bailucode', name: '白鹿编码',
  login: 'https://bailucode.com/auth/', origins: ['https://bailucode.com'], readPath: '/auth/',
  verificationPage: '/auth/', adapter: bailu }, host), 'bailucode')

export const QuWork = host => accountPlugin({ id: 'quwork', name: 'QuWork',
  login: 'https://llm.rrzu.com/login', origins: ['https://llm.rrzu.com'], readPath: '/api/user/self', adapter: quwork }, host)

// A JSON document keeps the account read off the product page, whose startup asks for the day's grant.
export const Meoo = host => accountPlugin({ id: 'meoo', name: '秒悟 Meoo',
  login: 'https://meoo.com/', origins: ['https://meoo.com'], readPath: '/api/v1/user/me', adapter: meoo }, host)

export const CodeArts = host => withModelAccess(accountPlugin({ id: 'codearts', name: '华为云码道',
  login: 'https://devcloud.cn-north-4.huaweicloud.com/chat/login?service=https%3A%2F%2Fdevcloud.cn-north-4.huaweicloud.com%2Fchat%2Frest%2Fme',
  origins: ['https://devcloud.cn-north-4.huaweicloud.com'], readPath: '/chat/rest/me', verificationPage: '/chat/',
  adapter: codearts }, host), 'codearts')
