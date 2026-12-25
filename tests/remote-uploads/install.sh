#!/bin/sh
# Inside the disposable WordPress CLI container.
set -eu
deps=/packages/gq-s3-uploads
fixtures=$deps/gq-config/scripts/wordpress
cp -R "$deps/vendor/roots/wordpress-full/." .
ln -s "$deps/vendor/wp-plugin/woocommerce" wp-content/plugins/woocommerce
ln -s /checkout/tests/e2e/stubs/getquick-ecommerce wp-content/plugins/getquick-ecommerce
ln -s /checkout wp-content/plugins/gq-payments
wp config create --dbname=shop --dbuser=shop --dbpass=disposable --dbhost=db --skip-salts --extra-php <<'PHP'
define('WP_MEMORY_LIMIT', '512M');
define('DISABLE_WP_CRON', true);
PHP
wp core install --url="$1" --title=Shop --admin_user=demo --admin_password=disposable-shop-only --admin_email=demo@example.test --skip-email
mkdir -p wp-content/mu-plugins /tmp/fake-r2/objects /tmp/gq-site
echo /tmp/gq-site/logs > /tmp/fake-r2/log-dir
echo 0 > /tmp/fake-r2/delay
php -S 127.0.0.1:9000 "$fixtures/fake-r2.php" >/tmp/bucket.log 2>&1 &
cp "$fixtures/remote-uploads-fixture.php" wp-content/mu-plugins/aa-remote-uploads.php
cp /checkout/tests/e2e/mu-plugins/gq-test-env.php wp-content/mu-plugins/
echo "<?php require '$deps/gq-config/gq-config.php';" > wp-content/mu-plugins/gq-config.php
wp plugin activate woocommerce getquick-ecommerce gq-payments
wp eval-file "$fixtures/remote-uploads-setup.php" > /tmp/product.json
wp option update woocommerce_default_country PT
wp option update woocommerce_currency EUR
php -S 0.0.0.0:8080 >/tmp/shop.log 2>&1 &
