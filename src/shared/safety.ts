import type { ApprovalMode } from '../types/messages';
import type { InteractiveElement, PageSnapshot } from '../types/page';

export interface UrlCheckResult {
  injectable: boolean;
  reason?: string;
}

const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'devtools://',
  'view-source:',
  'chrome-search://',
];

const RESTRICTED_HOSTS = [
  'chrome.google.com/webstore',
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com/addons',
];

export function checkUrlInjectable(url?: string): UrlCheckResult {
  if (!url) {
    return { injectable: false, reason: '当前标签页无有效网址，请先打开普通网页。' };
  }
  const lower = url.toLowerCase();
  for (const prefix of RESTRICTED_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return {
        injectable: false,
        reason: `浏览器受限页面（${prefix}）禁止插件读取或操作页面内容，请切换到普通网页。`,
      };
    }
  }
  for (const host of RESTRICTED_HOSTS) {
    if (lower.includes(host)) {
      return {
        injectable: false,
        reason: '浏览器扩展商店页面受 Chrome 安全策略保护，禁止插件注入脚本。',
      };
    }
  }
  if (!lower.startsWith('http://') && !lower.startsWith('https://') && !lower.startsWith('file://')) {
    return {
      injectable: false,
      reason: `不支持操作此协议页面（${url.split(':')[0]}:）。`,
    };
  }
  return { injectable: true };
}

export interface RiskAssessment {
  requiresApproval: boolean;
  reason?: string;
  riskLevel: 'low' | 'high';
}

const HIGH_RISK_KEYWORDS = [
  // Chinese high-impact actions
  '提交',
  '发送',
  '发布',
  '删除',
  '移除',
  '清空',
  '注销',
  '支付',
  '付款',
  '结算',
  '下单',
  '购买',
  '确认订单',
  '登录',
  '登入',
  '注册',
  '授权',
  '同意并继续',
  '退出登录',
  '转账',
  // English high-impact actions
  'submit',
  'send',
  'publish',
  'post',
  'delete',
  'remove',
  'destroy',
  'erase',
  'pay',
  'payment',
  'checkout',
  'purchase',
  'buy now',
  'place order',
  'confirm order',
  'sign in',
  'log in',
  'login',
  'sign up',
  'register',
  'authorize',
  'logout',
  'log out',
  'transfer',
];

const SEARCH_SAFE_KEYWORDS = [
  '搜索',
  '查找',
  '查询',
  '筛选',
  '过滤',
  'search',
  'find',
  'filter',
  'query',
  'go',
];

const PASSWORD_OR_AUTH_KEYWORDS = [
  'password',
  'passwd',
  'pwd',
  'otp',
  'verification code',
  'captcha',
  'cvv',
  'card number',
  '密码',
  '验证码',
  '口令',
  '银行卡',
  '信用卡',
];

function collectElementText(el?: InteractiveElement): string {
  if (!el) return '';
  return [el.text, el.ariaLabel, el.placeholder, el.name, el.type, el.href]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function matchesAny(haystack: string, keywords: string[]): string | null {
  for (const kw of keywords) {
    if (haystack.includes(kw)) return kw;
  }
  return null;
}

export function assessToolCallRisk(
  toolName: string,
  input: Record<string, unknown>,
  approvalMode: ApprovalMode,
  latestSnapshot?: PageSnapshot | null,
): RiskAssessment {
  if (approvalMode === 'auto') {
    return { requiresApproval: false, riskLevel: 'low' };
  }

  const elementId = typeof input.elementId === 'number' ? input.elementId : undefined;
  const targetElement =
    elementId !== undefined
      ? latestSnapshot?.interactiveElements.find((el) => el.id === elementId)
      : undefined;

  const combinedElementText = collectElementText(targetElement);
  const reasonText = typeof input.reason === 'string' ? input.reason.toLowerCase() : '';

  if (toolName === 'type_text') {
    if (targetElement?.type?.toLowerCase() === 'password') {
      return {
        requiresApproval: true,
        riskLevel: 'high',
        reason: '检测到正在向密码框输入内容，建议人工确认或手动接管输入。',
      };
    }
    const authMatch = matchesAny(combinedElementText, PASSWORD_OR_AUTH_KEYWORDS);
    if (authMatch) {
      return {
        requiresApproval: true,
        riskLevel: 'high',
        reason: `目标输入框涉及敏感凭据（匹配「${authMatch}」），需要你的确认。`,
      };
    }
    if (input.pressEnter === true) {
      const isSearchBox =
        targetElement?.type?.toLowerCase() === 'search' ||
        matchesAny(combinedElementText + ' ' + reasonText, SEARCH_SAFE_KEYWORDS) !== null;
      if (!isSearchBox) {
        return {
          requiresApproval: true,
          riskLevel: 'high',
          reason: '此操作将在输入文本后按回车提交表单或发送内容，请确认是否继续。',
        };
      }
    }
    return { requiresApproval: false, riskLevel: 'low' };
  }

  if (toolName === 'click_element') {
    const isSearchAction =
      matchesAny(combinedElementText, SEARCH_SAFE_KEYWORDS) !== null &&
      matchesAny(combinedElementText, ['删除', '支付', 'delete', 'pay', 'purchase']) === null;

    if (!isSearchAction) {
      if (targetElement?.type?.toLowerCase() === 'submit') {
        return {
          requiresApproval: true,
          riskLevel: 'high',
          reason: `即将点击表单提交按钮「${targetElement.text || targetElement.ariaLabel || `#${elementId}`}」，请确认是否执行。`,
        };
      }

      const elMatch = matchesAny(combinedElementText, HIGH_RISK_KEYWORDS);
      if (elMatch) {
        return {
          requiresApproval: true,
          riskLevel: 'high',
          reason: `即将点击高风险操作元素「${targetElement?.text || targetElement?.ariaLabel || `#${elementId}`}」（涉及「${elMatch}」），请确认。`,
        };
      }

      const reasonMatch = matchesAny(reasonText, HIGH_RISK_KEYWORDS);
      if (reasonMatch) {
        return {
          requiresApproval: true,
          riskLevel: 'high',
          reason: `此点击操作意图涉及敏感变更（${reasonMatch}），请确认是否继续。`,
        };
      }
    }
    return { requiresApproval: false, riskLevel: 'low' };
  }

  if (toolName === 'press_key') {
    const key = typeof input.key === 'string' ? input.key.toLowerCase() : '';
    if (key === 'enter' && matchesAny(combinedElementText + ' ' + reasonText, SEARCH_SAFE_KEYWORDS) === null) {
      return {
        requiresApproval: true,
        riskLevel: 'high',
        reason: '即将按下 Enter 键，可能触发提交或发送操作，请确认。',
      };
    }
  }

  if (toolName === 'close_tabs') {
    const tabIds = Array.isArray(input.tabIds) ? input.tabIds : [];
    if (tabIds.length >= 3) {
      return {
        requiresApproval: true,
        riskLevel: 'high',
        reason: `即将批量关闭 ${tabIds.length} 个标签页，请确认以免丢失未保存内容。`,
      };
    }
  }

  return { requiresApproval: false, riskLevel: 'low' };
}
