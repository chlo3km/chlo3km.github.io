# Portfolio

A small website with a home page, an about page and a projects page. It needs no build step.

## Put it online

1. On GitHub, create a new **public** repository named `yourusername.github.io` (use your own username).
2. Choose **uploading an existing file**, then drag in everything inside this folder. Drag the contents, not the folder itself.
3. Commit the upload.
4. Open **Settings > Pages**. Under **Branch**, pick `main` and `/ (root)`, then save.
5. After a minute or two the site is at `https://yourusername.github.io`.

## Edit it

1. Go to `https://yourusername.github.io/edit.html`.
2. Click any text to change it. Use the buttons on images to swap them, or drop a file on them.
3. Press **Edit project page** on any project to add photos, captions, text, presentations and videos.
4. Your draft saves in that browser as you go. Visitors still see the last published version.
5. Press **Preview** to see it with the animations, then **Publish**.

Anyone can open the edit page, but only someone with your access key can publish.

## The access key

Publishing needs a GitHub token that can change this one repository.

1. Open https://github.com/settings/personal-access-tokens/new
2. Under **Repository access**, choose **Only select repositories** and pick this one.
3. Under **Permissions**, add **Contents** and set it to **Read and write**.
4. Generate it, copy it and paste it into the Publish window.

Keep the key private and never put it in a file here. Only tick "Remember the key" on your own computer.

To publish without a key, press **Download files instead**, unzip the download and upload what is inside to the repository.

## Files

- `content.js`: all the text, plus the list of projects
- `images/`: photos
- `files/`: presentations you upload (appears after the first one)
- `project.html`: the page each project opens
- `css/site.css`: the look. Colors are at the top.
- `js/site.js`: draws the pages and runs the animations
- `js/editor.js`, `css/editor.css`, `edit.html`: edit mode

The typeface is TeX Gyre Heros, free to use under the GUST Font License.
