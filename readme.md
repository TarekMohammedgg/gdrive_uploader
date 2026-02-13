# GDrive Auto Image Uploader

This plugin helps you automatically upload images to your Google Drive when you paste or drag them into Obsidian. It keeps your notes clean and your images safe in the cloud.

## Installation

1.  Open Obsidian.
2.  Go to **Settings** > **Community Plugins** > **Browse**.
3.  Search for **GDrive Auto Image Uploader**.
4.  Click **Install**.
5.  After installation, click **Enable**.

---

## Configuration Guide (Step-by-Step)

This guide will help you set up the connection between Obsidian and your Google Drive. Please follow each step carefully.

### Part 1: Create a Project in Google Cloud

1.  Open your web browser and go to the [Google Cloud Console](https://console.cloud.google.com/).
2.  Log in with your Google account.
3.  In the top-left corner, click on the project dropdown menu (next to the Google Cloud logo).
4.  Click the **New Project** button.
5.  Enter a name for your project, such as `Obsidian Uploader`.
6.  Click **Create**.
7.  Wait a moment for the project to be created, then select it from the notifications or the project dropdown.

### Part 2: Enable the Google Drive API

1.  In the Google Cloud Console, use the search bar at the very top of the page.
2.  Type `Google Drive API` and press Enter.
3.  Click on **Google Drive API** in the search results.
4.  Click the blue **Enable** button.

### Part 3: Configure the OAuth Consent Screen

1.  In the left sidebar menu, click on **APIs & Services** > **OAuth consent screen**.
2.  Select **External** for the User Type.
3.  Click **Create**.
4.  Fill in these details:
    *   **App name**: `Obsidian Plugin` (or any name you like).
    *   **User support email**: Select your email address.
    *   **Developer contact information**: Enter your email address again.
5.  Click **Save and Continue** at the bottom.
6.  On the **Scopes** page, click the **Add or Remove Scopes** button.
7.  In the list, find and check the box for `.../auth/drive.file`. This permission allows the plugin to create and open files.
8.  Click **Update**.
9.  Click **Save and Continue**.
10. On the **Test Users** page, click **Add Users**.
11. Enter your Google email address and click **Add**.
12. Click **Save and Continue**.
13. Click **Back to Dashboard**.

### Part 4: Create Credentials (Client ID & Secret)

1.  In the left sidebar, click on **Credentials**.
2.  Click **+ Create Credentials** at the top.
3.  Select **OAuth client ID**.
4.  For **Application type**, choose **Web application**.
5.  Name it `Obsidian Web Client`.
6.  Scroll down to **Authorized redirect URIs**.
7.  Click **+ Add URI**.
8.  Paste this exact link: `https://developers.google.com/oauthplayground`
9.  Click **Create**.
10. A window will pop up with your **Client ID** and **Client Secret**.
11. Keep this window open. You will need these codes.

### Part 5: Get the Refresh Token

1.  Open a new tab and go to the [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
2.  Click the **Settings icon (gear icon)** on the top right.
3.  Check the box **Use your own OAuth credentials**.
4.  Copy the **Client ID** and **Client Secret** from your Google Cloud tab and paste them here.
5.  Click **Close**.
6.  On the left side, scroll down to **Drive API v3**.
7.  Click the arrow to expand it.
8.  Check the box for `https://www.googleapis.com/auth/drive.file`.
9.  Click the blue button **Authorize APIs**.
10. Log in with your Google account.
11. Click **Continue** if asked (since the app isn't verified yet).
12. Click **Allow**.
13. You will be redirected back to the Playground.
14. Click the blue button **Exchange authorization code for tokens**.
15. You will see a **Refresh token** in the response box. Copy this long string.

### Part 6: Final Setup in Obsidian

1.  Go back to Obsidian.
2.  Go to **Settings** > **Community Plugins** > **GDrive Auto Image Uploader**.
3.  Paste your **Client ID** into the matching field.
4.  Paste your **Client Secret** into the matching field.
5.  Paste your **Refresh Token** into the matching field.

### Part 7: Set the Destination Folder

1.  Go to your Google Drive in your browser.
2.  Create a new folder where you want your images to be saved (e.g., `Obsidian Images`).
3.  Open that folder.
4.  Look at the address bar URL. It looks like this: `https://drive.google.com/drive/folders/ABC123xyz...`
5.  Copy the last part (the ID code: `ABC123xyz...`).
6.  In Obsidian Settings, paste this ID into the **Folder ID** field.
7.  Click the **Save Settings** button.
8.  Click **Test Connection** to make sure everything works.

---

## How to Use

*   **Paste**: Just paste an image into any note. The plugin will upload it and replace the link.
*   **Drag & Drop**: Drag an image file into your note.
*   **Existing Images**: Use the command "Upload Asset Files for Current Note" to upload images already in your note.
