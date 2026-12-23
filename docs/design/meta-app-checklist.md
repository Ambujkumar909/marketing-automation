# Meta app checklist for Relay

Do these in the Meta app dashboard (developers.facebook.com, your app) before turning on competitor capture, automatic comment replies, calendar publishing or DMs. About 20 minutes.

1. **Use cases and permissions.** Under App Review → Permissions and features, confirm the app has, with Advanced Access where it serves other people's accounts:
   - `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` (competitor reads through Business Discovery)
   - `instagram_content_publish` (calendar publishing)
   - `instagram_manage_comments` (comment replies)
   - `instagram_manage_messages` and `pages_messaging` (DMs, only if you plan to switch them on)
2. **Stated use matches what Relay now does.** Open each permission's submitted use-case text. It should say, in plain words, that the app reads public posts of business accounts to benchmark the brand's own content, analyses those posts with AI to describe and categorise them (for the best ones also the slides, video frames and spoken words), and deletes downloaded pictures and videos after analysis. If the text only mentions "analytics" or "benchmarking", update it and resubmit: the Meta Platform Terms ask for re-review before materially changing how data is processed (section 3.a.vii).
3. **Data handling answers.** In App Settings → Data Handling Questions (or the annual Data Use Checkup), confirm the answers cover: data is processed by a service provider (Anthropic, for AI analysis), raw pictures are deleted after analysis and at most after 7 days, videos are never stored, and no data is sold or used to train models.
4. **Privacy policy URL.** The app's privacy policy should mention competitor post analysis, AI processing and the retention above.
5. **Business verification.** Business Settings → Security Center shows the business as verified (needed for Advanced Access).
6. **Token owner.** The Instagram professional account and its Facebook Page belong to Moomba's Business Manager, and the person who creates the token has a role on the Page.
7. **Webhooks (for instant replies).** Once Relay has its public HTTPS address, subscribe the app to Instagram `comments` and `messages` webhooks; until then Relay checks every 30 minutes.
8. **Rate and spam limits.** Keep automatic replies to templates, one per person per day, and DMs inside the 24-hour messaging window, as Relay enforces.

Record the date you checked each item in Relay's audit log notes or HANDOFF.md.
