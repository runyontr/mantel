# Recipes

Save a recipe from a link or by typing it in, then show it on the kitchen wall.

Mantel's address is **https://tinybox.tailc7ae89.ts.net**. It only opens on a device that is
signed in to the family's Tailscale network, with Tailscale switched on.

## Android: share a recipe to Mantel

### Set up once per phone

1. Install Tailscale, sign in to the family's network, and switch it on.
2. Open https://tinybox.tailc7ae89.ts.net in **Chrome**.
3. Chrome's ⋮ menu → **Add to Home screen** → **Install**. Choose Install, not "Create
   shortcut": a shortcut doesn't appear in the share menu.

The installed app is called **Calendar** on the phone.

### Every time

1. On the recipe's page, in Chrome or another app, tap **Share**.
2. Pick **Calendar**. It may be under **More** the first time; hold its icon to pin it.
3. The recipe is saved straight away. When its name appears, tap **Show on the wall**.

If the page can't be read, Mantel says why and offers a form to type the recipe in. The link
stays saved. Shared text with no link in it is kept too, to type the recipe in from.

Android sends the share by POST, so its title and text never appear in an address, in the
browser's history or in Mantel's access log.

### If Calendar isn't in the share menu

- **The app was installed before sharing was added.** Chrome updates installed apps by itself,
  but it can take a day or more. To have it now, uninstall Calendar and install it again.
- **It was added as a shortcut.** Remove it and install it from Chrome as above.
- **It was just installed.** Give Android a minute, then open the share menu again.

If sharing opens a page saying the site can't be reached, nothing was saved. Switch Tailscale on
and share the recipe again.

## iPhone: a Shortcut

iPhones don't let a web app into the share menu, so this uses Apple's Shortcuts app. The iPhone
needs Tailscale, signed in and switched on, just like Android.

1. Open **Shortcuts**, tap **+**, and name the shortcut **Show on the wall**.
2. In its details (ⓘ), turn on **Show in Share Sheet**. Set it to receive **URLs** and
   **Safari web pages**.
3. Add the action **Get URLs from Input**, with **Shortcut Input** as its input.
4. Add the action **Get Contents of URL** and set:
   - URL: `https://tinybox.tailc7ae89.ts.net/api/recipes`
   - Method: **POST**
   - Request Body: **JSON**, with two fields:
     - `url`, type **Text**: the **URLs** result of step 3
     - `show_now`, type **Boolean**: **true**
5. Add the action **Show Result**, showing **Contents of URL**.

To use it, tap **Share** on a recipe's page and pick **Show on the wall**. This saves the recipe
and shows it on the wall in one go. The result is the saved recipe as raw text. `"status":
"fetching"` in it is normal: the page is read in the next few seconds.

These steps have not been tried on an iPhone yet.

## Laptop

Open https://tinybox.tailc7ae89.ts.net/recipes, paste the link, and press **Save**. **Add by
hand** is for a recipe that has no page.

## On a recipe's page

- **Show on the wall** (on the wall itself: **Start cooking**).
- **Add to Groceries**: untick what you already have, then add the rest to the Groceries list.
- **Tonight's dinner**: asks first if something else is planned.
- **Edit**, and **Delete**. Nothing can be deleted from the wall.

## What can be reached from where

| From | Mantel |
| --- | --- |
| A phone or laptop with Tailscale on, at home or away | Works |
| A device without Tailscale, or with it switched off | Doesn't open at the address above |
| The public internet | Nothing is reachable; there is no public address |

Mantel has no login: anyone on the Tailscale network can use all of it. Keep it off the public
internet. In particular, don't turn on Tailscale Funnel for it.

The recipe site has to be public too. Mantel fetches the page itself, without your logins, so a
page behind a subscription may not be readable. It refuses links to devices on the home network.
