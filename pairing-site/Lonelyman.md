# Lonelyman Bot Pairing Website

Small pastel pink/white mobile-friendly pairing page.

## Deploy the static website
You can host this folder on any static web host or serve it from Termux. Keep the HTML, CSS and JS files together.

## Backend still required
This is the website frontend only. Pairing codes and real online/connected-user counts must come from a secure Railway backend that manages WhatsApp sessions. The frontend expects:

- `GET /api/status` → JSON such as `{"online":true,"connectedUsers":2}`
- `POST /api/pair` with `{"number":"234..."}` → JSON such as `{"code":"ABCD-1234","message":"Link it in WhatsApp"}`

Before use, replace `API_BASE` in `app.js` with the Railway backend's public URL. Do not expose WhatsApp auth/session files or API secrets in this static site.

## Termux quick preview
From inside this folder:
```sh
pkg install python
python -m http.server 8080
```
Open `http://127.0.0.1:8080` in your browser to preview it.
