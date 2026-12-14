FROM postgres:18-alpine
RUN apk add --no-cache aws-cli bash coreutils
WORKDIR /app
COPY postgres-native/scripts/pg-backup.sh /usr/local/bin/pg-backup.sh
RUN chmod 0755 /usr/local/bin/pg-backup.sh
CMD ["bash", "/usr/local/bin/pg-backup.sh", "backup"]
