FROM node:22-alpine
RUN apk add --no-cache bash python3 postgresql-client aws-cli diffutils
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
RUN install -m 0755 postgres-native/scripts/pg-backup.sh /usr/local/bin/pg-backup.sh
ENV NODE_ENV=production
CMD ["npm", "run", "start:postgres"]
