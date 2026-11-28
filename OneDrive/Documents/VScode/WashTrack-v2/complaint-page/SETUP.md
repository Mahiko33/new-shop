# Setting up the online complaint form

Customers open a simple page on their phone, send a complaint or a star rating, and it appears on
**Customer Complaints** in WashTrack within a minute. It is free. Setup takes about 20 minutes.

How it fits together:

```
Customer's phone ──▶ the form (GitHub Pages) ──▶ Google Sheet "inbox" (the shop's own Google account)
                                                          │
                       WashTrack on the shop PC checks it every minute and saves new ones
```

- The shop PC is never opened to the internet. It only asks the inbox for new complaints.
- The inbox never holds customers' names or phone numbers, only fingerprints, order numbers and what the customer typed.
  After WashTrack saves a complaint, it is deleted from the inbox.

You need: the shop's Google account, a GitHub account, and the database update (step 0).

---

## Step 0. Database update (once per PC)

Open `server/database/update-2026-11.sql` in SQL Server Management Studio and press **Execute (F5)**.
It is safe to run again; part 6 adds the complaint tables.

## Step 1. The inbox: a Google Sheet with a small script

1. Sign in to the **shop's** Google account (not a personal one). Turn on 2-Step Verification for it.
2. Go to **sheets.google.com**, make a **Blank** spreadsheet, and name it `Fronia Laundry complaints`.
3. Click **Extensions → Apps Script**. Delete the sample code, then copy everything from
   `complaint-page/Code.gs` and paste it in. Click **Save** and name the project `Fronia complaints`.
4. Click the **gear (Project Settings)** on the left → **Script properties** → **Add script property**:
   - Property: `SHOP_KEY`
   - Value: the text after `COMPLAINT_INBOX_KEY=` in `server/.env` (it was made for you)

   Click **Save script properties**.
5. Go back to the **Editor** (the `< >` icon). In the function list at the top, choose `setup`, then click **Run**.
   Google asks for permission: **Review permissions** → choose the shop account → **Advanced** →
   **Go to Fronia complaints (unsafe)** → **Allow**. (It says "unsafe" only because it's your own script, not one Google reviewed.)
   The sheet now has two tabs: **Links** and **Inbox**.
6. Click **Deploy → New deployment** → the gear next to "Select type" → **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**

   Click **Deploy** and copy the **Web app URL**. It ends with `/exec`.

> Changed `Code.gs` later? Use **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**,
> so the address stays the same.

## Step 2. The form: GitHub Pages

1. On GitHub, click **+ → New organization → Free**, and name it `fronialaundry`.
   (The form's address will be `https://fronialaundry.github.io/c/`. Another name changes the address.)
2. In the new organization, click **New repository**. Name it exactly `fronialaundry.github.io`, choose **Public**, and click **Create**.
3. On your PC, open `complaint-page/c/index.html` and set the two lines near the bottom:
   ```js
   var INBOX_URL = "https://script.google.com/macros/s/……/exec";   // the Web app URL from step 1
   var SHOP_PHONE = "0917 000 0000";                                 // optional: shown when customers should call
   ```
4. In the repository, click **uploading an existing file**. Drag in `complaint-page/index.html` and the whole
   `complaint-page/c` folder. Click **Commit changes**. (Don't upload `Code.gs` or this file; they aren't needed there.)
5. Go to **Settings → Pages**. Under "Build and deployment", choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and click **Save**.
6. Wait 1 to 2 minutes, then open `https://fronialaundry.github.io/c/`. You should see "FRONIA LAUNDRY · Feedback and complaints".

## Step 3. Connect WashTrack

1. Open `server/.env` and fill in:
   ```
   COMPLAINT_PAGE_URL=https://fronialaundry.github.io/c/
   COMPLAINT_INBOX_URL=the Web app URL from step 1 (ends with /exec)
   COMPLAINT_INBOX_KEY=   (already filled in; leave it)
   ```
   On the shop PC (the installed app), the settings file is `%APPDATA%\Wash Track\.env`. Add the same three lines there.
2. Restart the server (Ctrl+C, then `npm start`). The terminal shows
   `Online complaint form: checking for new complaints every minute.`
3. In WashTrack, go to **Settings → Customer feedback link** and click **Check now**. It should say **Connected**.

> **Connect only one WashTrack to the inbox:** the shop PC. If two PCs check the same inbox, complaints get split
> between them. After testing on this PC, empty the three lines here again.

## Step 4. Test it before turning on the text

1. Make a test order with **your own number**, then mark it Finished and **Claimed**.
   (Every claimed or delivered order gets its form entry, even while the text is off.)
2. On your phone, open `https://fronialaundry.github.io/c/`, type the order number and your number, and send a test complaint.
   Within a minute it appears on **Customer Complaints**. Click **Resolve** to finish the test.
3. Turn on **Settings → Send a thank-you text with the feedback link**. Claim test orders using numbers on
   **Globe, Smart and DITO**, and check that each text arrives and the link opens.
4. If a network never gets the text, turn the switch off and ask Semaphore support to approve your form's address.
   You can also buy your own domain later and point it to the same GitHub page (GitHub Pages → Custom domain).

## The QR code for the counter

Open `https://fronialaundry.github.io/c/` in Google Chrome, click the **share icon** in the address bar →
**Create QR code** → **Download**, and print it with a line such as:

> Problem with your laundry, or want to leave feedback? Scan here.
> You'll need your order number (it's in our text) and your mobile number.

## If something goes wrong

Settings → Customer feedback link shows the problem:

| Message | Fix |
|---|---|
| The online inbox refused the key | `COMPLAINT_INBOX_KEY` in `.env` and `SHOP_KEY` in the Google script must be exactly the same. |
| The online inbox didn't answer properly | Check `COMPLAINT_INBOX_URL` (it ends with `/exec`), and that the deployment is for **Anyone**. |
| Can't reach the online inbox | The shop PC has no internet right now. Complaints wait in the inbox and arrive when it's back. |
| The form says "Not set up yet" | `INBOX_URL` in `c/index.html` on GitHub still says `PASTE_…`. |

## The rules

- One report (complaint **or** rating) per order. The form works for **7 days** after pickup or delivery.
- The customer's mobile number must match the order. This stops strangers from sending fake complaints.
- Only the owner (Admin) resolves complaints. The Cashier can log complaints that come by phone, Messenger or walk-in.
- The "your laundry is ready" text never has a link, so it always gets through.
