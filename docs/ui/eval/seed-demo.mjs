// Demo data for UI screenshots. Throwaway database only: refuses anything but 127.0.0.1:55432/relay_ui.
// Usage: start the dev server (docs/ui/eval/dev.mjs) once so migrations run, then: node docs/ui/eval/seed-demo.mjs
import postgres from 'postgres'

const ADMIN = 'postgres://postgres:test@127.0.0.1:55432/relay_ui'
const BASE = process.env.UI_BASE || 'http://127.0.0.1:4290'
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE)) throw Error('UI_BASE must be a local address')

export const DEMO = { email: 'demo@relay.test', password: 'Saffron-Lotus-Kettle-41', name: 'Asha Rao', orgName: 'Moomba Snacks' }

const db = postgres(ADMIN, { onnotice: () => {}, max: 1 })
const res = await fetch(BASE + '/api/v1/auth/signup', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ ...DEMO, timezone: 'Asia/Kolkata', currency: 'INR', locale: 'en-IN' }),
})
if (!res.ok && res.status !== 409) throw Error('signup failed: ' + res.status + ' ' + (await res.text()))

const [u] = await db`select id from users where email = ${DEMO.email}`
const [{ org_id: org }] = await db`select org_id from memberships where user_id = ${u.id}`
await db`update users set email_verified_at = now() where id = ${u.id}`
await db`update orgs set timezone = 'Asia/Kolkata', currency = 'INR', locale = 'en-IN', name = ${DEMO.orgName} where id = ${org}`
const [{ n }] = await db`select count(*)::int n from channels where org_id = ${org}`
if (n) {
  console.log('already seeded')
  process.exit(0)
}

// Deterministic pseudo-random so every screenshot run sees the same numbers.
let s = 42
const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
const pick = (a) => a[Math.floor(rnd() * a.length)]
const day = 86400e3
const now = Date.now()

await db`insert into brands (org_id, name, voice, audience, cta, facts) values (${org}, 'Moomba', 'Warm, playful, proud of Indian snacking. Short sentences.', 'Health-minded urban snackers, 22-40', 'Order on moomba.in', 'Roasted makhana, 6 flavours, no palm oil') on conflict (org_id) do nothing`

const team = [['Kabir Mehta', 'admin'], ['Neha Iyer', 'manager'], ['Rohan Das', 'creator'], ['Priya Nair', 'analyst']]
for (const [name, role] of team) {
  const email = name.split(' ')[0].toLowerCase() + '@relay.test'
  const [m] = await db`insert into users (email, name, password_hash, email_verified_at) values (${email}, ${name}, 'x', now()) returning id`
  await db`insert into memberships (org_id, user_id, role) values (${org}, ${m.id}, ${role})`
}

const chan = async (platform, handle, followers, extra = {}) =>
  (await db`insert into channels ${db({ org_id: org, platform, handle, external_id: handle, credentials: Buffer.from([0]), followers, last_synced_at: new Date(now - 3600e3), token_expires_at: new Date(now + 40 * day), token_checked_at: new Date(now - 3600e3), created_by: u.id, ...extra })} returning id`)[0].id
const ig = await chan('instagram', 'moomba.snacks', 18420)
const th = await chan('threads', 'moomba.snacks', 3260)
const fb = await chan('facebook', 'Moomba Snacks', 9150)

const comps = []
for (const [handle, name, f] of [['crunchy.makhana', 'Crunchy Makhana Co', 42100], ['phoolnut', 'Phoolnut', 12800], ['lotus.bites', 'Lotus Bites', 27500], ['snackalaya', 'Snackalaya', 8900]])
  comps.push([(await db`insert into competitors (org_id, platform, handle, display_name, followers, last_synced_at) values (${org}, 'instagram', ${handle}, ${name}, ${f}, now()) returning id`)[0].id, f])

const audience = async (kind, id, end, growth) => {
  for (let d = 120; d >= 0; d--)
    await db`insert into audience_daily (org_id, account_kind, account_id, day) values (${org}, ${kind}, ${id}, (now() - ${d + ' days'}::interval)::date) on conflict do nothing`
  await db`update audience_daily set followers = ${end} - floor((now()::date - day) * ${growth} * (0.8 + random() * 0.4))::int where org_id = ${org} and account_id = ${id}`
}
await audience('channel', ig, 18420, 42)
await audience('channel', th, 3260, 9)
await audience('channel', fb, 9150, 6)
for (const [id, f] of comps) await audience('competitor', id, f, Math.round(f / 900))

const hooks = ['Makhana, but make it masala.', 'Your 4 pm slump has met its match.', 'Roasted, never fried. Taste the difference.', 'Peri peri makhana is back in stock!', 'Diwali gift boxes are live.', 'What flavour should we drop next?', 'Behind the scenes at our Bihar farm.', 'Protein you can actually snack on.', 'Movie night essentials.', 'Office drawer upgrade.']
const formats = ['IMAGE', 'CAROUSEL_ALBUM', 'VIDEO', 'VIDEO', 'IMAGE']
const media = async (kind, id, count, scale, platform = 'instagram') => {
  for (let i = 0; i < count; i++) {
    const at = new Date(now - (i + 0.3) * (100 / count) * day - rnd() * 6 * 3600e3)
    const format = pick(formats)
    const boost = format === 'VIDEO' ? 1.8 : format === 'CAROUSEL_ALBUM' ? 1.3 : 1
    const likes = Math.round(scale * boost * (0.5 + rnd() * 1.2))
    const row = { org_id: org, account_kind: kind, account_id: id, platform, external_id: kind[0] + id.slice(0, 6) + i, permalink: null, caption: pick(hooks) + ' #makhana #healthysnacks', format, published_at: at, likes, comments: Math.round(likes * (0.03 + rnd() * 0.05)), shares: Math.round(likes * 0.04 * rnd()), saves: Math.round(likes * 0.08 * rnd()), reach: kind === 'channel' ? Math.round(likes * (9 + rnd() * 6)) : null, views: format === 'VIDEO' ? Math.round(likes * 22) : null }
    const [m] = await db`insert into media ${db(row)} returning id`
    for (let k = 3; k >= 0; k--) await db`insert into media_metrics (media_id, org_id, observed_at, likes, comments, reach) values (${m.id}, ${org}, ${new Date(at.getTime() + (4 - k) * day)}, ${Math.round(likes * (1 - k * 0.2))}, ${Math.round(row.comments * (1 - k * 0.2))}, ${row.reach && Math.round(row.reach * (1 - k * 0.2))})`
  }
}
await media('channel', ig, 48, 620)
await media('channel', th, 18, 140, 'threads')
for (const [id, f] of comps) await media('competitor', id, 30, f / 40)

const camp = async (name, goal, offer, budget, start, end, status = 'active') =>
  (await db`insert into campaigns (org_id, name, goal, offer, budget, starts_at, ends_at, status, created_by) values (${org}, ${name}, ${goal}, ${offer}, ${budget}, ${new Date(now + start * day)}, ${new Date(now + end * day)}, ${status}, ${u.id}) returning id`)[0].id
const diwali = await camp('Diwali gift boxes', 'Sell 1,500 gift boxes', '15% off with code DIYA15', 85000, -10, 12)
const launch = await camp('Peri peri relaunch', 'Win back lapsed buyers', 'Free sample with every order', 40000, -3, 25)
await camp('Monsoon munchies', 'Awareness in Mumbai and Pune', '', 25000, -80, -40, 'completed')

const post = (channel_id, status, caption, at, extra = {}) =>
  db`insert into posts ${db({ org_id: org, channel_id, status, caption, scheduled_at: at, created_by: u.id, ...extra })}`
const later = (d, h = 18) => new Date(Math.floor((now + d * day) / day) * day + (h - 5.5) * 3600e3)
for (let i = 1; i <= 9; i++) await post(i % 3 ? ig : th, 'scheduled', pick(hooks), later(i, pick([9, 13, 18, 20])), { campaign_id: i % 2 ? diwali : launch, approved_by: u.id })
for (const c of ['Behind the scenes: roasting day at the Darbhanga unit.', 'Carousel: 5 ways to eat makhana at work.', 'Reel: peri peri taste test with the team.']) await post(ig, 'pending_approval', c, later(3 + rnd() * 6), { campaign_id: launch })
for (const c of ['Draft: festive recipe with jaggery makhana', 'Draft: customer love wall', 'Draft: founder story, part 2', 'Draft: pack shot for new pouch']) await post(pick([ig, th, fb]), 'draft', c, null)
await post(fb, 'failed', 'Diwali hampers: last day for delivery before the festival!', new Date(now - 2 * day), { error: 'Facebook rejected the image: aspect ratio must be between 4:5 and 1.91:1.', attempts: 3, campaign_id: diwali })
const pub = await db`select id, published_at, caption from media where account_kind = 'channel' and account_id = ${ig} order by published_at desc limit 12`
for (const m of pub) {
  const [p] = await db`insert into posts (org_id, channel_id, status, caption, scheduled_at, published_at, external_id, created_by, approved_by, campaign_id) values (${org}, ${ig}, 'published', ${m.caption}, ${m.published_at}, ${m.published_at}, ${'p' + m.id.slice(0, 8)}, ${u.id}, ${u.id}, ${diwali}) returning id`
  await db`update media set post_id = ${p.id} where id = ${m.id}`
}

const people = ['Ananya S', 'Vikram Patel', 'Meera K', 'Arjun Reddy', 'Fatima Khan', 'Sanjay Gupta', 'Ishita Bose', 'Rahul Verma', 'Divya Menon', 'Karan Malhotra', 'Pooja Singh', 'Aditya Joshi']
const asks = ['Do you ship to Bangalore? Need 20 boxes for our office.', 'Is the peri peri one very spicy?', 'Loved the gift box! Do you do corporate orders?', 'Where can I buy this in Pune?', 'Can I get a bulk price for 200 packs?', 'Are these gluten free?', 'My order hasn\'t arrived yet, it\'s been 6 days.', 'Collab? I run a fitness page with 40k followers.', 'Best flavour for kids?', 'Do you have a distributor in Hyderabad?', 'Is there a subscription option?', 'Wow this looks so good 😍']
const msgIds = []
for (let i = 0; i < people.length; i++) {
  const replied = i % 3 === 2
  const [m] = await db`insert into messages (org_id, channel_id, kind, external_id, sender_id, sender_name, body, received_at, reply, replied_at, replied_by) values (${org}, ${ig}, ${i % 4 === 3 ? 'comment' : 'dm'}, ${'m' + i}, ${'s' + i}, ${people[i]}, ${asks[i]}, ${new Date(now - (i * 5 + 1) * 3600e3)}, ${replied ? 'Thank you! We have sent you the details.' : null}, ${replied ? new Date(now - i * 4 * 3600e3) : null}, ${replied ? u.id : null}) returning id`
  msgIds.push(m.id)
}
const stages = [['new', 0], ['new', 12000], ['qualified', 48000], ['qualified', 22000], ['proposal', 160000], ['proposal', 35000], ['won', 90000], ['won', 18000], ['lost', 30000]]
for (let i = 0; i < stages.length; i++)
  await db`insert into leads (org_id, contact, channel_id, message_id, campaign_id, stage, value, notes, created_at) values (${org}, ${people[i]}, ${ig}, ${msgIds[i]}, ${i % 2 ? diwali : launch}, ${stages[i][0]}, ${stages[i][1]}, ${i === 4 ? 'Corporate Diwali order, 400 boxes. Wants invoice by Friday.' : ''}, ${new Date(now - (i + 1) * 1.5 * day)})`

console.log('seeded org', org)
await db.end()
