# Derrota · copia estática de la demo

Web de la prueba de concepto de Derrota (rutas marítimas con coste esperado), de la práctica de Datos Masivos y Encadenados (UC3M, curso 2026-2027).

**Web:** https://uc3m-100614734-et-al.github.io/derrota-demo/?origin=ESALG&dest=CNSHA

Es una copia estática: no hay servidor detrás. La prueba de concepto completa es una API REST (FastAPI) sobre MongoDB en réplica y MinIO, y se ejecuta en local. Aquí están la misma página y las respuestas de esa API guardadas en `data/`, tal como las devolvió con los datos del 2 de diciembre de 2026, que son los de la memoria.

- `index.html` y `static/`: la web, con D3.js. Solo cambia la función que pide los datos: lee los ficheros de `data/` en vez de llamar a la API.
- `data/`: una respuesta por fichero, para los 72 pares de puertos, cada corredor y cada velocidad, más las noticias, la línea temporal y las fuentes.

Los incidentes son una réplica simulada (la API de NGA ASAM no respondió), y así aparece marcado en la web.
