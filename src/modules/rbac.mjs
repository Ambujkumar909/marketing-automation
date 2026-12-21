export const ROLES = ['owner', 'admin', 'manager', 'creator', 'analyst', 'viewer']

const ALL = ROLES
const LEADS = ['owner', 'admin']
const MANAGERS = ['owner', 'admin', 'manager']

export const PERMISSIONS = {
  'org.manage': LEADS,
  'org.delete': ['owner'],
  'members.manage': LEADS,
  'audit.view': LEADS,
  'channels.manage': LEADS,
  'automation.manage': LEADS,
  'brand.manage': MANAGERS,
  'competitors.manage': MANAGERS,
  'campaigns.manage': MANAGERS,
  'content.approve': MANAGERS,
  'inbox.reply': MANAGERS,
  'leads.manage': MANAGERS,
  'content.create': ['owner', 'admin', 'manager', 'creator'],
  'inbox.view': ['owner', 'admin', 'manager', 'creator'],
  'ai.use': ['owner', 'admin', 'manager', 'creator', 'analyst'],
  'content.view': ALL,
  'analytics.view': ALL,
}

export const can = (role, perm) => PERMISSIONS[perm]?.includes(role) ?? false
export const permissionsFor = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p))
// Lower index = more authority. Nobody may grant or change a role above their own.
export const outranks = (a, b) => ROLES.indexOf(a) <= ROLES.indexOf(b)
