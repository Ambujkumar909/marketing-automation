# Relay | Single-brand marketing studio

## Run with Docker Desktop

From this directory run the following command.

    docker compose up -d --build --wait

Open http://localhost:4173 and create the owner password immediately on a trusted machine. For this live installation, enter the code from Owner-Setup.txt during first setup. Keep the code private. Fresh live deployments need a random SETUP_CODE in .env. Use at least 12 characters and keep the password in a password manager. Sign out under Brand settings. Sessions expire after eight hours and are cleared by a restart. The owner is shared by the demo and live workspaces.

Docker stores data in the named workspace volume. The original host studio.sqlite file is a separate pre-migration copy. The container never automatically imports it. Avoid running a separate host server against stale data. A restart can process overdue approved posts. Stop with docker compose stop and resume with docker compose start. To apply changes to .env run docker compose up -d --force-recreate --wait. Review [system design and REST API](ARCHITECTURE.md) before changing deployments.

## Moomba quick start

1. Open [Relay](http://localhost:4173), use the private setup code and create a password. Save the audience, voice and call to action in Brand settings. Check Competitors and Intelligence. The four starting handles are editable through removal and addition.
2. Before enabling publishing, rotate any token exposed in chat. Replace IG_TOKEN locally and recreate the container. Keep .env, Owner-Setup.txt, library and backups private.
3. In PowerShell from studio run `.\Connect-Claude.ps1`. The masked prompt verifies access to the configured model before replacing ANTHROPIC_API_KEY and recreating Relay. Alternatively edit the key locally and recreate the container. The restart signs you out.
4. Choose Media library and Claude caption for one draft. For a sequence choose Automations and Plan a series. Provide approved facts and select draft mode first. Claude receives the selected local JPEG for visual context. Hosted assets use descriptive metadata. Text and images may contain private information, so check them before submission.
5. The series uses up to five Claude calls per caption and limits starts to 12 per rolling 24 hours. Other Claude actions are separately billable. Review drafts and check the queue before resuming. Automatic scheduling requires explicit selection. A failed review leaves material for human review. When available, the first insights after 24 hours from linked posts inform later runs.
6. For uncertain deliveries use Planner and Review. A unique recent match is a hint only. Verify it on Instagram before creating another post.

See the [five-repository audit](REPOSITORY-AUDIT.md) for implementation coverage and remaining work.

## Backup and recovery

Run **node database.mjs backup** from this folder with Docker running. This takes an online SQLite backup and checks integrity, foreign keys and workspace JSON. Keep a separate encrypted copy of backups. This helper supports snapshots up to 512 MiB. No automatic backup schedule is enabled.

Run **node database.mjs import FILE** only when restoring into a stopped, empty volume. Build the service first. The helper refuses to overwrite a populated volume. A recovery rehearsal can use a distinct Compose project by setting COMPOSE_PROJECT_NAME before importing. Do not launch a live copy against the same account. Preserve the old volume until the replacement has been checked. Removing a volume destroys its contents.

## Demo and scheduling

Demo profiles, posts and inbound DMs are fictional. Try a shipping rule in Automations and simulate a matching message in Inbox. The scheduler checks every 15 seconds. Use Competitors → Post history for observed changes and Reports for saved Claude briefs. Stopping tracking preserves the archive. Only observations made during successful syncs can be stored.

## Live configuration (experimental)

Use a Meta app with Facebook Login and a linked Instagram professional account. Supply an access token authorized for the account, media publishing and business discovery. For messaging use an appropriate messaging token and permissions. Obtain access and any necessary app review separately. There is no OAuth or token renewal UI. Set these variables in a private local .env file with your own values.

    MODE=live
    IG_ID=your_numeric_instagram_professional_account_id
    IG_TOKEN=your_access_token
    GRAPH_VERSION=vXX.X
    INBOX=off
    FB_PAGE_ID=your_numeric_linked_page_id
    REPORTS=on
    SETUP_CODE=your_random_first_setup_secret
    TRACK_HANDLES=handle1,handle2

Replace vXX.X with the Graph API version configured for your app. Recreate the container. Check Brand settings for errors. Use a test account before scheduling anything. Live and demo records are separate. Hosted media requires public HTTPS URLs. Local JPEGs from the library folder are imported at startup. Publishing a local photo temporarily exposes that one file at a random HTTPS address through Cloudflare. Anyone with the address can fetch it while active. Relay checks the returned bytes before submission. A tunnel failure can prevent publication. Use a JPEG for photos or a compatible video for Reels. Verify ambiguous failures on Instagram before rescheduling. Removing a queue entry cannot undo an external publish.

With REPORTS=on the latest six eligible owned posts are checked for metrics and comments. With FB_PAGE_ID and no optional DM_TOKEN the adapter requests the linked Page token from Meta. Set INBOX=on to poll recent conversations every five minutes. The adapter uses the Instagram account ID for conversations and sends. Verify endpoints and permissions for your Meta configuration. Relay processes up to ten recent messages in each of up to 20 conversations. Only a new inbound text at the head of a conversation can trigger an automatic reply. Polling may miss messages beyond this window. Rules match substrings in creation order. Disable rules before reconnecting if you want manual replies only. Automatic replies require a new matching message less than an hour old and no recent reply attempt to that sender. Review delivery failures manually.

Profile sync reads up to 25 posts per account every five minutes, including up to ten tracked professional competitors. The chart shows current interactions per post, not historical growth. Visible interaction totals omit unavailable counts. Competitor engagement rates and format averages require both likes and comments. Format tests are editable templates.

## Operating limits

Single trusted local operator, one process. Never expose this HTTP server publicly. SQLite stores captions, URLs and customer messages in plaintext with no automatic deletion. Protect the database and environment file. Scheduling and sync share one sequential worker. Before public deployment add TLS, multi-user authorization, protected storage, retention controls, webhooks, API quota handling and a durable job queue. Other networks need their own adapters and UI configuration.

Tests exercise the API handler in memory and simulate Meta container processing. They do not make external requests.

## Claude and campaign automation

Create a private .env here. Relay loads it on startup. Existing process variables take precedence. For a demo with Claude use

    MODE=demo
    ANTHROPIC_API_KEY=your_private_key
    ANTHROPIC_MODEL=claude-sonnet-4-6

The model is configurable. Use an ID available to your Anthropic account. Recreate the container after changing credentials. Never enter keys into brand fields, drafts or chat. Demo mode simulates social actions. Claude calls still cost money with a configured key.

1. Save audience, tone and CTA in Brand settings. Add accounts in Competitors. Demo handles use simulated results.
2. Open Intelligence. Topic counts compare two rolling seven-day samples of captions. Competitor posting windows use IST. The two 14-day activity windows use archived samples at the latest sync. The first sync can truncate older periods. Comparisons are observational and limited to visible posts, with no web-wide trend feed or video analysis.
3. Analyze with Claude sends brand fields, account names and up to 30 daily follower samples per account, up to 300 caption characters per sampled post, dates, formats and interaction counts. The analysis request excludes inbox messages, leads, API credentials and images. Weekly reports are optional, run while the server is on, and are archived automatically. Reports lists the latest 100 briefs. Failed attempts are logged under Automations. Check claims before publishing.
4. Add public media URLs to Media library. Create a campaign, choose a cadence and optionally rotate selected media. Claude writing sends the brand, offer, goal, angles and latest findings. Template generation is offline. Links include UTM parameters. Use tracked destination analytics separately. Check drafts, dates, links and media before bulk scheduling.
5. Automations can pause publishing, automatic replies and weekly reports. It does not cancel work already in progress. Resuming processes overdue scheduled posts. Use Leads to attribute DM enquiries to campaigns and record won value manually in a single currency.

Optional Mastodon text publishing uses MASTODON_SERVER (HTTPS origin) and MASTODON_TOKEN in live mode. This shares the Instagram workspace and still requires Instagram configuration. Use only one instance and account per workspace. No Mastodon inbox or metrics yet.

For development use Node 24.22 or later. Run node test.mjs for in-memory checks and node docker-test.mjs after building the image for isolated container tests on port 4197. The optional browser-test.mjs uses Edge and playwright-core installed in the relay-browser folder of the operating system temporary directory. All browser tests run on an isolated in-memory demo. Lucide icons and Manrope ship with licenses in this directory.

## Competitor comparisons

Open Intelligence to compare recent posts against the same account’s previous posts in the same format. Relay considers up to 400 archived posts per account and compares the last 14 days at the latest sync with up to 12 earlier posts from the preceding 90 days. It requires three complete comparison posts and a positive median. Each account contributes up to three results. The dashboard ranks the top five ratios. A multiple of 2 means twice the typical visible interaction count. The comparison does not control for post age or paid promotion. Claude receives the measured comparisons when you request an analysis.

## Verification

Run node test.mjs, node integration-test.mjs, node editorial-test.mjs and node browser-test.mjs. Build with docker compose build and run node docker-test.mjs to check the image, password persistence and actual timer dispatch with demo data. These checks never publish to a real social channel or use a paid Claude request.

## Read-only Instagram connection test

Open Brand settings → Test connection. Match the version in Meta Graph API Explorer and enter a Facebook user access token locally. The authenticated check requests Page links, grants and recent account data from Meta. It does not save credentials or change workspace mode. It checks up to five linked accounts among the first 100 Pages. Grant status alone cannot establish delivery or Business Discovery access.
