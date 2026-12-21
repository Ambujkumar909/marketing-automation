export async function checkInstagram({ token, version }) {
  if (typeof token !== 'string' || !/^\S{20,8192}$/.test(token))
    throw Error('Enter a Facebook user access token without spaces.')
  if (typeof version !== 'string' || !/^v\d{1,3}\.\d{1,2}$/.test(version))
    throw Error(
      'Enter the API version shown in Graph API Explorer, such as v24.0.',
    )
  const client = instagram({ id: 'me', token, version })
  const [pages, grants] = await Promise.all([
    client.graph(
      'me/accounts?fields=id,name,instagram_business_account&limit=100',
    ),
    client.graph('me/permissions?limit=100'),
  ])
  if (!Array.isArray(pages.data) || !Array.isArray(grants.data))
    throw Error('Unexpected Meta response. Check your token type.')
  const permissions = [
    'pages_show_list',
    'pages_read_engagement',
    'instagram_basic',
    'instagram_manage_insights',
    'instagram_content_publish',
    'instagram_manage_messages',
  ]
  const missing = permissions.filter(
    (p) =>
      !grants.data.some((g) => g.permission === p && g.status === 'granted'),
  )
  const accounts = []
  for (const page of pages.data) {
    const id = page.instagram_business_account?.id
    if (!id || !/^\d+$/.test(id)) continue
    const result = { id, page: page.name }
    try {
      const profile = await instagram({ id, token, version }).profile()
      Object.assign(result, {
        name: profile.name,
        followers: profile.followers,
        posts: profile.posts.length,
      })
    } catch (e) {
      result.error = e.message
    }
    accounts.push(result)
    if (accounts.length === 5) break
  }
  return {
    pages: pages.data.length,
    accounts,
    missing,
    version,
    limited: !!pages.paging?.next || accounts.length === 5,
  }
}
export function instagram({ id, token, version, dmToken, pageId }) {
  async function messagingToken() {
    if (dmToken) return dmToken
    if (!pageId) return token
    const pages = await graph(
      'me/accounts?fields=id,instagram_business_account,access_token&limit=100',
    )
    dmToken = pages.data?.find(
      (p) => p.id === pageId && p.instagram_business_account?.id === id,
    )?.access_token
    if (!dmToken)
      throw Error(
        'Reconnect the Facebook Page linked to this Instagram account.',
      )
    return dmToken
  }
  async function graph(path, body, dm = false) {
    const r = await fetch(
      'https://graph.facebook.com/' + version + '/' + path,
      {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + (dm ? await messagingToken() : token),
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      },
    )
    const data = await r.json()
    if (
      dm &&
      data.error?.code === 200 &&
      /disabled access/i.test(data.error.message)
    )
      throw Error(
        'Instagram DM access is off. Enable Allow access to messages in Instagram → Message controls → Connected tools.',
      )
    if (data.error?.code === 110)
      throw Error(
        'Account unavailable. Check the exact professional Instagram handle.',
      )
    if (data.error?.code === 190)
      throw Error(
        'Meta rejected this token. Generate a new Facebook user token for Relay Marketing.',
      )
    if (!r.ok || data.error)
      throw Error(
        'Meta request failed (' +
          (data.error?.code || r.status) +
          '). Check account, permissions and media.',
      )
    return data
  }
  const fields =
    'username,followers_count,media.limit(25){id,caption,like_count,comments_count,media_type,permalink,timestamp}'
  return {
    graph,
    async insights(mediaId) {
      const result = await graph(
        mediaId +
          '/insights?metric=reach,saved,shares,views,total_interactions',
      )
      return Object.fromEntries(
        result.data.map((m) => [
          m.name,
          m.values?.[0]?.value ?? m.total_value?.value ?? null,
        ]),
      )
    },
    async comments(mediaId) {
      const r = await graph(
        mediaId + '/comments?fields=id,text,username,timestamp&limit=50',
      )
      return r.data
        .filter((c) => c.id && c.text)
        .map((c) => ({
          id: c.id,
          body: c.text,
          name: c.username || 'Instagram',
          time: Date.parse(c.timestamp),
          mediaId,
        }))
    },
    async commentReply(commentId, message) {
      const r = await graph(commentId + '/replies', { message })
      if (!r.id) throw Error('Verify the reply on Instagram.')
      return r.id
    },
    async profile(handle) {
      const query = handle
        ? 'business_discovery.username(' + handle + '){' + fields + '}'
        : fields
      const r = await graph(id + '?fields=' + encodeURIComponent(query))
      const p = handle ? r.business_discovery : r
      if (!p?.username) throw Error('Profile unavailable')
      return {
        name: p.username,
        followers: p.followers_count,
        posts: (p.media?.data || []).map((m) => ({
          id: m.id,
          caption: m.caption || '',
          likes: m.like_count,
          comments: m.comments_count,
          type: m.media_type,
          url: m.permalink,
          time: Date.parse(m.timestamp),
        })),
        updated: Date.now(),
      }
    },
    async publish(p, save, keepLinkOpen = false) {
      if (!p.container) {
        const media =
          p.type === 'Reel'
            ? { media_type: 'REELS', video_url: p.url }
            : { image_url: p.url }
        p.container = (
          await graph(id + '/media', { ...media, caption: p.caption })
        ).id
        if (!p.container) throw Error('Missing container')
        save()
      }
      const readStatus = async () =>
        (await graph(p.container + '?fields=status_code')).status_code
      let status = await readStatus()
      const deadline = Date.now() + 36000
      while (
        keepLinkOpen &&
        status === 'IN_PROGRESS' &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        status = await readStatus()
      }
      if (status === 'IN_PROGRESS') return false
      if (status !== 'FINISHED') throw Error('Container status ' + status)
      const result = await graph(id + '/media_publish', {
        creation_id: p.container,
      })
      if (!result.id) throw Error('Verify publication on Instagram')
      p.remote = result.id
      return true
    },
    async inbox() {
      const r = await graph(
        id +
          '/conversations?platform=instagram&fields=messages.limit(10){id,message,from,created_time}&limit=20',
        null,
        true,
      )
      return r.data
        .flatMap((c) => {
          const messages = [...(c.messages?.data || [])].sort(
            (a, b) => Date.parse(b.created_time) - Date.parse(a.created_time),
          )
          const lastOutbound = messages.find(
            (m) => String(m.from?.id) === String(id),
          )
          return messages.flatMap((m, index) => {
            const time = Date.parse(m.created_time)
            if (
              !m.id ||
              !m.message ||
              !m.from?.id ||
              String(m.from.id) === String(id) ||
              !Number.isFinite(time) ||
              time > Date.now()
            )
              return []
            return [
              {
                id: m.id,
                user: m.from.id,
                name: m.from.username || m.from.id,
                body: m.message,
                time,
                latest: index === 0,
                answered:
                  !!lastOutbound &&
                  Date.parse(lastOutbound.created_time) >= time,
              },
            ]
          })
        })
        .sort((a, b) => b.time - a.time)
    },
    async reply(m, body) {
      const r = await graph(
        id + '/messages',
        { recipient: { id: m.user }, message: { text: body } },
        true,
      )
      if (!r.message_id) throw Error('Check delivery on Instagram')
    },
  }
}
