# Deploying FI-CMIS (GitHub → Your Server)

## 1. Push This Project to GitHub
Create a new empty repository on GitHub (e.g. `https://github.com/<your-org>/fi-cmis.git`), then run:

```bash
git remote add origin https://github.com/<your-org>/fi-cmis.git
git push -u origin main
```

## 2. First-Time Setup on Your Linux Server
SSH into your server (Node.js 20+ and PM2 recommended):

```bash
sudo mkdir -p /var/www/fi-cmis
sudo chown $USER:$USER /var/www/fi-cmis
git clone https://github.com/<your-org>/fi-cmis.git /var/www/fi-cmis
cd /var/www/fi-cmis
npm ci

# Start with PM2 (auto-restart & persistence)
npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

Verify the server is healthy:
```bash
curl http://127.0.0.1:3000/health
```

*(Optional)* Configure HTTPS using `deploy/nginx.conf.example` and Certbot (`sudo certbot --nginx -d yourdomain.com`).

## 3. Enable Automatic Deployments on Every Push (GitHub Actions)
In your GitHub repository go to **Settings → Secrets and variables → Actions** and add:

| Secret | Example Value |
|---|---|
| `SERVER_HOST` | `your.server.ip.or.domain` |
| `SERVER_USER` | `ubuntu` or `root` |
| `SERVER_SSH_KEY` | Private SSH key authorized on your server |
| `SERVER_PORT` | `22` *(optional)* |
| `SERVER_APP_DIR` | `/var/www/fi-cmis` *(optional)* |

Once configured, every push to `main` automatically runs `npm run test:step16` and deploys to your server with zero-downtime PM2 reload.
