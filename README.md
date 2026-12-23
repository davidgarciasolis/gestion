# Frontend Web · Muebles Avenida (Gestión)

Interfaz web para gestionar **Pedidos**, **Albaranes**, **Proveedores** y **Clientes** conectada a la API PHP (`api-php`). Replica la estructura, lógica de negocio, diseño visual y hoja de pedido imprimible de la aplicación de escritorio en Python (`gestorDocumentar`).

## Estructura

- `index.html`: Shell principal (login, cabecera, pestañas, paneles maestro-detalle y modales).
- `styles.css`: Sistema visual basado en la paleta de Muebles Avenida (`#164783`, `#205A94`, `#F0F5FA`, `#DEEAF6`, `#9E2434`).
- `config.js`: URL base por defecto de la API (`https://api3.mueblesavenida.com`).
- `js/api.js`: Cliente HTTP con autenticación (`Authorization: Bearer <token|ak_...>`), paginación automática y CRUD sobre `/items/{tabla}`.
- `js/domain.js`: Lógica de negocio portada de Python (normalización de búsquedas, agrupación de clientes, cálculo de recepción pendiente `orderReceipt`, construcción de payloads con `data` serializado como JSON string).
- `js/print.js`: Generador de la nota de pedido imprimible en A4 vertical (con logo y marca de agua de Muebles Avenida).
- `js/app.js`: Controlador de vistas, formularios modales, sincronización automática de estados (`Pedido ↔ Recibido`) y atajos (`Ctrl/Cmd+F`, `Ctrl/Cmd+N`, `Esc`).
- `assets/`: Logotipo y marca de agua de Muebles Avenida.

## Configuración

Sin paso de compilación ni dependencias externas. Sirve la carpeta con cualquier servidor estático:

```bash
cd /home/noname/gestion
python3 -m http.server 8080
```

En la pantalla de acceso puedes desplegar **Configuración de API** para cambiar la URL base si pruebas en otro entorno.

### Nota sobre CORS

El backend (`api/.env`) debe permitir el origen desde el que se sirva este frontend en `CORS_ORIGIN`.

### Diferencias respecto a la app de escritorio

- Los **adjuntos binarios** de albaranes (`delivery_files`) no existen en la migración MariaDB (`004_gestor_tienda.sql`), por lo que la gestión de albaranes trabaja con los datos estructurados y artículos.
- Las **copias de seguridad `.sqlite3`** y la **importación de archivos `.xls` (xlrd)** pertenecían al entorno local Python.
