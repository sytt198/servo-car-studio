idf_component_register(SRCS "main.c" INCLUDE_DIRS "."
    REQUIRES esp_driver_ledc esp_driver_gpio esp_wifi esp_netif esp_event esp_http_server nvs_flash esp_timer cjson
    EMBED_TXTFILES "index.html")
