# ShareAnything SEO report (14 December 2026)

Nothing here guarantees a ranking. The changes make the site readable and describable to search engines; rankings also depend on competition, links from other sites and time. **Nothing has been submitted or indexed yet.**

## 1. Files

**Created:** `share-files-online/`, `free-file-transfer/`, `share-files-without-login/`, `send-large-files/`, `transfer-files-between-devices/`, `share-files-using-qr-code/`, `online-photo-video-sharing/` (each with `index.html`), `sitemap.xml`, `robots.txt`, `404.html`, `favicon.svg`, `favicon-96.png`, `apple-touch-icon.png`, `og-image.png`, `SEO-REPORT.md`

**Modified:** `index.html`, `style.css`, `.github/workflows/deploy.yml`, `README.md`

**Unchanged:** all JavaScript, `config.js`, `vendor/`, `fonts/` (the sharing architecture is the same)

## 2. Before and after

| Item | Before | After |
|---|---|---|
| Title | ShareAnything — Peer-to-peer file sharing | ShareAnything — Free Online File Sharing Without Login |
| Indexable pages | 1 | 8 |
| Canonical, robots meta | None | All 8 pages |
| Open Graph / X cards | None | All 8 pages, with share image |
| Structured data | None | WebSite, WebApplication, Person; WebPage and BreadcrumbList on guides |
| Sitemap, custom 404 | None | Added |
| H1 elements in homepage HTML | 2 (one hidden) | 1 |
| Developer credit | None | Footer on every page and About section |

Lighthouse, local server with gzip (lab figures, not real visitor data):

| Page | Performance mobile / desktop | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Homepage before | 93–100 / 100 | 100 | 100 | 100 |
| Homepage after | 96–100 / 100 | 100 | 100 | 100 |
| Large-files guide | 100 / 100 | 100 | 100 | 100 |

The SEO score was already 100 before: Lighthouse only checks basics, not content. Performance is effectively unchanged; the mobile figure varies between runs.

## 3. Keyword to page

| Page | Search intent |
|---|---|
| Home | online file sharing, file sharing website, share files online, ShareAnything |
| share-files-online | how to share files online, peer to peer file sharing |
| free-file-transfer | free file transfer |
| share-files-without-login | share files without login / account / registration |
| send-large-files | send large files online |
| transfer-files-between-devices | phone to computer, computer to phone, transfer between devices |
| share-files-using-qr-code | share files using QR code |
| online-photo-video-sharing | share photos and videos |

Not every listed phrase appears word for word; forcing them all in would be keyword stuffing. Documents and ZIP files are covered in homepage text, without separate thin pages.

## 4. Titles and descriptions

| Page | Title | Description |
|---|---|---|
| `/share/` | ShareAnything — Free Online File Sharing Without Login | Share files online free, with no account. Send photos, videos, documents and ZIPs from browser to browser using a link or QR code, with no compression. |
| `/share/free-file-transfer/` | Free File Transfer: No Fees, No Sign-Up — ShareAnything | What free means here: no price, account or paid tier. See how ShareAnything transfers files without cloud storage, and the limits that come with that. |
| `/share/online-photo-video-sharing/` | Share Photos and Videos Without Compression — ShareAnything | Send original photos and videos with no resizing or re-encoding. Includes tips on iPhone HEIC files and removing location data before sharing. |
| `/share/send-large-files/` | Send Large Files Online: Sizes and Speed — ShareAnything | Send large files browser to browser. Realistic size limits by device, estimated transfer times by upload speed, and how to avoid a failed transfer. |
| `/share/share-files-online/` | Share Files Online from Your Browser — ShareAnything | Learn how to share files online with a link: pick files, send the link, and the other person downloads the originals from your browser. No sign-up. |
| `/share/share-files-using-qr-code/` | Share Files with a QR Code — ShareAnything | Turn files on your screen into a QR code another phone can scan. Step-by-step instructions, what to do if scanning fails, and safety tips. |
| `/share/share-files-without-login/` | Share Files Without Login or Account — ShareAnything | Send files without registering, an email address or a password. How link-only sharing works, what stays visible, and how to share safely. |
| `/share/transfer-files-between-devices/` | Transfer Files Between Phone and PC — ShareAnything | Move files from Android or iPhone to a Windows PC or Mac, or back again, using only a web browser. No cable and no app to install. |

## 5. Structured data

All JSON-LD parses, and all blocks pass a type check against the Schema.org vocabulary (`schema-dts`). **Google's Rich Results Test has not been run**; run it after publishing.

- **FAQPage left out on purpose:** Google stopped showing FAQ rich results on [7 May 2026](https://www.elementera.com/blog/google-has-removed-faq-rich-results). The FAQs are ordinary page text.
- **No app rich result expected:** it needs genuine ratings or reviews, and none were invented.
- **Organization left out:** this is a personal project, so the developer is a Person.
- Breadcrumbs are the only markup here likely to affect how a result looks.

## 6. Sitemap and robots.txt

- The sitemap lists exactly the 8 canonical URLs (checked).
- **`/share/robots.txt` is ignored by crawlers.** They read it [only at the host root](https://developers.google.com/crawling/docs/robots-txt/create-robots-txt). Nothing is blocked without it. If you have a repository named `rituuusinghhh.github.io`, put a copy of the file at its top level. Otherwise just submit the sitemap directly.

## 7. Crawlability

With JavaScript disabled, every page has its headings, text, links, metadata and credit in the HTML. Receiver links (`#s=…`) are fragments, so private sessions are not separate indexable URLs.

## 8. Mobile and performance

No horizontal overflow at 320, 390, 768 and 1366 px. No console errors or missing files. Guide pages load no application JavaScript. All 26 transfer tests passed on the built site (local signaling server, Chromium).

## 9. Deploy

1. **First** replace `.github/workflows/deploy.yml`: open it on GitHub, tap the pencil, paste the new contents, commit.
2. Then **Add file > Upload files** and drag in everything else from the new `shareanything` folder, including the seven guide folders (use a computer; phones often cannot upload folders).
3. In **Actions**, wait for the green tick. Then open a guide page and `/share/sitemap.xml` to confirm.

## 10. Google and Bing

**Google Search Console** (https://search.google.com/search-console)
1. Add property, choose **URL prefix**, enter `https://rituuusinghhh.github.io/share/`. (A Domain property is not possible on github.io.)
2. Verify with **HTML file**: download the `google….html` file, upload it to the top of the repository, wait for deployment, press **Verify**. Keep the file there.
3. **Sitemaps**: submit `sitemap.xml`.
4. **URL inspection**: paste the homepage address, then **Request indexing**. Repeat for each guide.
5. Check **Pages** and **Performance** after a few days to weeks.

**Bing Webmaster Tools** (https://www.bing.com/webmasters)
1. Sign in and either import from Search Console, or add the site and verify with `BingSiteAuth.xml` uploaded to the top of the repository.
2. Submit `https://rituuusinghhh.github.io/share/sitemap.xml`.
3. Use **URL Submission** for the 8 pages.

## 11. Remaining issues

- **Competitive terms** such as "free file sharing" are held by established services. A new site is unlikely to rank for them soon. Longer queries and your brand name are more realistic.
- **Site name and favicon:** Google sets these per host, not per folder, so results may show the github.io name and not "ShareAnything". A custom domain (usually paid) is the fix.
- **Brand:** other projects use the name "ShareAnything".
- **No links from other sites yet.** Add the site to your portfolio and GitHub profile, and share honest tutorials where they help people.
- **Visitor and returning-user numbers are not measured.** Search Console shows search clicks only. No analytics were added.
- Product limits affect repeat use: no relay for blocked networks, and the sender must stay online.

## 12. Verify manually

- Deployment, Rich Results Test, and PageSpeed Insights on the live site
- Link preview in WhatsApp or another chat app
- A real two-device transfer, and Safari, Firefox, iPhone and Android (the guides describe these from how the code and browsers work, not from device tests)
- Search Console and Bing verification and indexing
