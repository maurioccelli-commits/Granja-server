FROM postgres:18-alpine
RUN apk add --no-cache aws-cli bash coreutils python3
WORKDIR /app
COPY postgres-native/scripts/pg-backup.sh /usr/local/bin/pg-backup.sh
COPY postgres-native/scripts/pg-r2-drill.sh /usr/local/bin/pg-r2-drill.sh
RUN chmod 0755 /usr/local/bin/pg-backup.sh /usr/local/bin/pg-r2-drill.sh
CMD ["bash", "/usr/local/bin/pg-r2-drill.sh"]
