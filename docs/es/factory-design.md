# Software Factory con IA: diseño de nivel 2

**Nombre:** la herramienta se llama **Kletus** (decidido el 19 de diciembre de 2026). Abarca la puerta de calidad, la fábrica y la sala que describe este documento.

17 de diciembre de 2026 · Victor Velázquez

La fábrica es una línea de seis estaciones que lleva una idea vaga hasta software en operación: en cada estación trabaja un agente, entre estación y estación hay una puerta que decide si el trabajo avanza, vuelve o requiere a una persona, y la puerta del código es la herramienta ya diseñada. Se apoya en dos documentos base: el [diseño de referencia](reference-design.md) (nivel 0, las reglas) y [cómo se construiría desde cero](construction.md) (nivel 1, la herramienta).

## A simple vista

![Seis estaciones, cada una con su puerta](img/factory-line.svg)

El trabajo recorre las seis estaciones en orden y la operación devuelve errores y pedidos nuevos a la entrada, cerrando el ciclo. Cada estación entrega su resultado a través de una puerta; la de la implementación es la herramienta ya diseñada en los niveles 0 y 1.

## Alcance

La fábrica cubre el recorrido completo, desde una idea vaga hasta el software desplegado y en operación, para varios productos.

| Aspecto | Definición |
| --- | --- |
| Qué produce | Productos propios y de terceros; varios a la vez |
| Dónde empieza | En una idea vaga: una frase, un audio, un error reportado |
| Dónde termina | En el software desplegado y vigilado en producción, cuyos errores vuelven como entrada |
| Quién la opera | Hoy una sola persona. Los roles quedan definidos para repartirlos cuando se sumen colaboradores |
| Participación del cliente | Ninguna dentro de la fábrica. Lo que el cliente pide entra como idea, cargada por el equipo |
| Agentes | Neutral: cada estación define un contrato y cualquier agente que lo cumpla sirve |
| Punto de partida | Desde cero |

### Cómo se apoya en los niveles anteriores

| Nivel | Documento | Qué aporta a la fábrica |
| --- | --- | --- |
| 0 | Diseño de referencia | Las reglas: principios P1 a P9, niveles de riesgo, tabla de decisión, escalones de confianza |
| 1 | Cómo se construiría desde cero | La herramienta que aplica esas reglas al código: es la puerta de la estación 4 |
| 2 | Este documento | La línea completa: las otras cinco estaciones, sus puertas y lo que las coordina |

### Qué no es

- No es un agente nuevo: orquesta agentes y herramientas que ya existen.
- No decide qué construir ni para quién: eso lo aprueba una persona en la estación 2.
- No reemplaza a la puerta del nivel 1: la contiene.
- No es un sistema para que el cliente siga su proyecto.

### Código abierto

La fábrica se publica como herramienta de código abierto, para que otras personas y organizaciones la copien y la usen. Eso fija cuatro reglas de diseño:

- **Ningún dato de un usuario vive en la herramienta.** Productos, rutas y casos de prueba privados están en los repos de cada usuario. Quien la creó es un usuario más.
- **No depende de un plan de GitHub ni de un agente.** Funciona en el plan gratuito y con cualquier agente que cumpla el contrato.
- **Sirve sin IA.** Los controles deterministas no necesitan clave de ningún proveedor; el revisor con IA es opcional.
- **La seguridad no depende de que las reglas sean secretas.** Lo que protege es que el agente no pueda cambiarlas ni saltearlas.

La unidad de instalación es el repo. La sala es una capa opcional para quien dirige varios repos juntos, con los mismos comandos.

## Principios de la fábrica

Los principios P1 a P9 del nivel 0 valen para toda la línea, no solo para el código; la fábrica agrega siete.

| ID | Principio | Consecuencia práctica |
| --- | --- | --- |
| F1 | La persona decide qué; los agentes, cómo | Ninguna especificación se construye sin aprobación humana |
| F2 | Toda estación entrega un artefacto y tiene su puerta | Lo que no deja un artefacto verificable no es una estación |
| F3 | Nada avanza sin su entrada aprobada | No hay código sin especificación aprobada, ni despliegue sin veredicto |
| F4 | Aislamiento por producto y por cliente | Código, credenciales, datos y contexto de un cliente no se mezclan con los de otro |
| F5 | Neutral al agente | La estación define qué recibe y qué entrega; el agente es intercambiable |
| F6 | La atención de la persona es el recurso escaso | Una sola bandeja de decisiones, decisiones de un minuto y tope de trabajo en curso |
| F7 | Primero manual, después automático | Una estación se automatiza cuando su versión manual ya funciona y se mide |

F7 es el que más protege contra el riesgo principal del proyecto, que es su tamaño: la fábrica puede usarse desde el primer día con plantillas y pasos manuales, y cada automatización se agrega donde los números muestran que hace falta.

## Estaciones

Son seis, identificadas S1 a S6; cada una transforma un artefacto en otro y lo entrega a través de su puerta.

### Qué hace cada estación

| Estación | Entra | Hace el agente | Sale |
| --- | --- | --- | --- |
| S1. Entrada | Una idea vaga | Quita datos personales y secretos del texto recibido, pregunta lo que falta, busca pedidos duplicados y relación con lo que ya existe | Pedido: problema, para quién, resultado esperado, producto y urgencia |
| S2. Especificación | Un pedido | Redacta la especificación; un revisor independiente busca huecos y contradicciones | Especificación: alcance, fuera de alcance, criterios de aceptación comprobables, riesgo previsto, impacto en datos y contratos |
| S3. Planificación | Una especificación aprobada | Divide en tareas, ordena dependencias, estima tamaño y nivel de riesgo | Plan: tareas con su criterio, dependencias y nivel previsto |
| S4. Implementación | Una tarea | Implementa y se autocorrige con los hallazgos | Cambio de código fusionado |
| S5. Entrega | Cambios fusionados | Arma la versión y sus notas, despliega a preproducción, corre pruebas de humo y despliega de forma gradual | Versión en producción, con notas |
| S6. Operación | Software en uso | Vigila errores y métricas, agrupa, diagnostica y propone; convierte en pedidos las vulnerabilidades y las dependencias vencidas que encuentra el escaneo nocturno | Incidentes clasificados, pedidos nuevos y casos para el banco de pruebas |

### Qué controla cada puerta

| Puerta de | Controles que bloquean | Cuándo interviene la persona |
| --- | --- | --- |
| S1 | Campos completos; producto identificado; no duplica un pedido abierto; sin datos personales ni secretos | Responde las preguntas del agente y fija la prioridad |
| S2 | Cada criterio de aceptación es comprobable; no contradice especificaciones vigentes; riesgo e impacto declarados | Siempre aprueba, al inicio. Es la decisión de qué se construye (F1) |
| S3 | Cada tarea cabe en el tope de tamaño; las tareas cubren todos los criterios; no hay dependencias circulares | Aprueba los planes con tareas de nivel 3 o con arquitectura nueva |
| S4 | Los controles C01 a C25 del nivel 0, según el nivel de riesgo | Según el escalón de confianza del repo; siempre en nivel 3 |
| S5 | Build reproducible; migraciones probadas; pruebas de humo en preproducción; vuelta atrás probada | Aprueba el paso a producción, al inicio; siempre si hay migración destructiva |
| S6 | Cada incidente clasificado por gravedad y vinculado al cambio que lo originó | Decide en incidentes graves. La vuelta atrás automática no espera aprobación |

Todas las puertas usan la misma mecánica que la del código: controles deterministas que bloquean, un revisor que informa, tres veredictos (avanzar, devolver al agente, escalar) y un resumen para la persona cuando escala.

### La conversación de la sala

La persona entra a S1, S2 y S3 por una sola conversación por sala. Ahí piensa una idea, la convierte en pedido, decide y ordena.

- La conversación no reemplaza ninguna puerta: una idea charlada pasa por pedido, especificación y plan, con su revisor independiente y la aprobación de la persona.
- No toca repos de producto. Escribe en el repo de la sala, por comandos que validan.
- Sus órdenes son una lista cerrada: priorizar, pausar, reanudar, retener y soltar. No existe una orden para fusionar, desplegar ni saltear una puerta.
- Priorizar solo vale para una tarea con plan aprobado.

### Recorridos cortos

No todo pasa por las seis estaciones con el mismo peso:

- **Corrección de un error.** El incidente de S6 entra a S1 ya con diagnóstico, y la especificación de S2 es una línea: el comportamiento esperado y el caso que lo reproduce.
- **Cambio de nivel 0.** Un texto o un documento salta S2 y S3, y va directo a S4.
- **Urgencia en producción.** S5 permite un carril rápido con aprobación humana explícita, que queda registrado y se revisa después.

En S5, un interruptor de funcionalidad es una opción cuando el producto lo soporta: la versión se despliega con la funcionalidad apagada y se enciende aparte, lo que permite apagarla ante un problema sin revertir el despliegue.

Por qué la entrada quita datos personales: los artefactos viven en Git, y lo que entra en un pedido queda en el historial para siempre.

## Artefactos

La línea mueve siete artefactos; cada uno es un archivo de texto con campos fijos, guardado en Git junto al producto al que pertenece.

| Artefacto | Lo produce | Contenido mínimo |
| --- | --- | --- |
| Pedido | S1 | Problema, para quién, resultado esperado, producto, urgencia, origen (idea, cliente, incidente o mantenimiento programado) |
| Especificación | S2 | Alcance, fuera de alcance, criterios de aceptación comprobables, riesgo previsto, impacto en datos y contratos, quién la aprobó |
| Plan | S3 | Lista de tareas, dependencias entre ellas y criterios de la especificación que cubre cada una |
| Tarea | S3 | Qué entrega, resultado comprobable, archivos o zona que puede tocar, nivel de riesgo previsto |
| Cambio | S4 | El PR, con su veredicto y su entrada en el registro de la puerta |
| Versión | S5 | Cambios incluidos, notas, resultado de las pruebas de humo, cómo volver atrás |
| Incidente | S6 | Qué falló, gravedad, cambio que lo originó, estación que debió frenarlo |

Reglas:

- **Trazabilidad de punta a punta.** Cada artefacto lleva el identificador del que lo originó. Desde un incidente se llega al cambio, a la tarea, a la especificación y al pedido.
- **Formato de texto con campos validables.** La puerta de cada estación comprueba que los campos existan antes de mirar el contenido.
- **En Git, no en una herramienta aparte.** Los artefactos se versionan, se revisan y se auditan igual que el código, y cualquier agente puede leerlos.
- **El campo «estación que debió frenarlo» del incidente** es el que hace mejorar a la fábrica: indica qué puerta reforzar.

La tarea declara además cinco campos, que el orquestador necesita para ordenar: la zona del código que toca, el contrato entre repos que cambia, a qué tareas espera, antes de qué fecha o hito no puede empezar y a qué externo espera.

Un plan que deja algo fuera de alcance le da destino: cada cosa postergada queda como pedido con dueño. La puerta de S3 lo comprueba.

Una tarea está «lista» solo si no deja dudas: tiene el enfoque decidido con las alternativas descartadas, las premisas escritas para poder comprobarse, lo que queda fuera de alcance y ninguna pregunta abierta. Antes de aprobar el plan, un agente nuevo lee cada tarea en frío, solo con la tarea y el repo; si tiene una duda de negocio, la tarea vuelve a planificación.

Las plantillas guardan además las decisiones ya tomadas, las preguntas abiertas con su recomendación y, por cada criterio de aceptación, la prueba que lo demuestra. Así ninguna estación vuelve a preguntar lo ya resuelto y cada criterio queda atado a su prueba.

La estación 4 empieza verificando si la tarea sigue vigente: si ya está hecha, si cambió el código de su zona, si sus premisas siguen siendo ciertas y si el enfoque sigue siendo el correcto. Si todo está vigente, el agente avanza sin preguntar.

## Piezas transversales

Cinco piezas sostienen la línea sin pertenecer a ninguna estación.

| ID | Pieza | Qué hace | Forma más simple que funciona |
| --- | --- | --- | --- |
| T1 | Catálogo | Lista productos y clientes: repos, lenguaje, criticidad, entornos, responsable y escalones de confianza | Un archivo por producto |
| T2 | Orquestador | Lleva la cola de trabajo y el estado de cada artefacto, decide qué sigue, lanza al agente de la estación y aplica los topes de trabajo en curso | Al inicio, la persona con una lista; después, un proceso que lee el estado desde Git |
| T3 | Memoria del proyecto | Guarda decisiones, arquitectura, convenciones y glosario de cada producto, para que cada agente arranque con contexto | Archivos de texto en el repo del producto |
| T4 | Bandeja de decisiones | Reúne en un solo lugar todo lo que requiere a una persona, de cualquier estación y producto, ordenado por urgencia | Una lista generada a partir de los escalamientos abiertos |
| T5 | Tablero | Muestra las métricas de la fábrica por estación y por producto | Un informe semanal generado desde los registros |

### Orquestador

Es la pieza que más tienta construir primero y la que conviene construir última (F7).

- El estado vive en los artefactos, no en el orquestador. Si el orquestador se cae o se reemplaza, nada se pierde.
- Una tarea se toma cuando sus dependencias están completas y hay lugar bajo el tope de trabajo en curso.
- El tope inicial es bajo: 2 tareas en curso por producto y 5 en toda la fábrica (*valores iniciales*), contadas por cupo de cada repo; una sala puede arrancar más bajo. Son valores iniciales de diseño; cada instalación los fija. Un punto de partida probado en el papel: una tarea por repo y seis en toda la sala, con freno automático cuando se acumulan decisiones sin responder. Subirlo antes de que la bandeja de decisiones se vacíe a tiempo solo acumula PRs esperando.
- No decide nada sobre el contenido: mueve trabajo y aplica veredictos de las puertas.

Dos tareas que tocan la misma zona del código no corren en paralelo: el orquestador compara la zona que declara cada tarea y deja en espera a la segunda. Los cambios se fusionan de a uno, por una cola propia de la fábrica, que no depende de la de GitHub y vuelve a verificar cada uno contra la base actualizada.

Es un programa sin IA: cada vez que corre lee Git y GitHub, calcula qué falta y lanza lo permitido. Cada tarea corre en una corrida nueva de agente, con su propia copia de trabajo; el orquestador nunca le escribe a una sesión abierta. No puede fusionar: fusiona la puerta. Lo que no pudo leer lo frena, nunca cuenta como «sin novedades».

### Bandeja de decisiones

Es la interfaz principal de la persona con la fábrica (F6).

- Cada entrada usa el resumen definido en el nivel 0: decisión, nivel, opciones, evidencia, recomendación y qué la haría cambiar.
- El orden es por urgencia: primero lo que frena producción, después lo que frena a más tareas.
- Cuando haya equipo, cada entrada se dirige al rol que puede decidirla.

Además de las decisiones, reúne otros dos tipos de entrada: los pendientes de la persona, cada uno con su fecha y las tareas que frena, y los fallos que no se arreglaron solos.

### Memoria del proyecto

- La escribe la fábrica como parte del trabajo: una decisión de arquitectura tomada en S2 o S3 queda registrada ahí.
- Es ruta protegida: un cambio del agente a la memoria se revisa, porque condiciona todo el trabajo posterior.
- No se comparte entre clientes (F4).

## Varios productos y clientes

La fábrica es una sola, pero cada producto corre aislado y cada cliente no ve ni comparte nada con otro.

### La sala: un grupo de productos

Por encima del producto está la sala: un grupo de productos que una persona dirige junta, con sus contratos entre repos. Cada equipo, y cada cliente cuando se trabaja para terceros, tiene su propia sala, y una sala no mezcla dos clientes.

El catálogo se reparte en dos repos:

- **Repo de la fábrica:** la herramienta, las plantillas de artefactos, las definiciones de las estaciones y la lista de salas.
- **Repo de cada sala:** sus productos y repos, los contratos entre ellos, los pedidos que cruzan repos o no tienen producto asignado, las decisiones de producto y las órdenes.

El repo de la sala no guarda código, credenciales ni datos de clientes. El detalle de construcción está en la [hoja de ruta](../roadmap.md).

### Qué se aísla

| Qué | Cómo |
| --- | --- |
| Código | Repos separados por producto; un agente recibe acceso solo al repo de su tarea |
| Credenciales y entornos | Propios de cada producto, guardados fuera del alcance del agente y usados solo por el proceso de entrega |
| Datos | Ningún agente trabaja con datos reales de producción; las pruebas usan datos de ejemplo |
| Contexto y memoria | La memoria del proyecto es por producto; una sesión de agente no mezcla dos clientes |
| Artefactos y registro | Viven en el repo de cada producto; los que cruzan repos, en el repo de la sala |

### Qué se comparte

- La herramienta del nivel 1, por versión.
- Las plantillas de artefactos y las definiciones de las estaciones.
- La bandeja de decisiones y el tablero, que muestran todos los productos de una sala a la persona que la dirige.

### Qué declara cada producto en el catálogo

| Dato | Para qué se usa |
| --- | --- |
| Dueño: propio o de un cliente | Reglas de confidencialidad y de propiedad del código |
| Criticidad: baja, media o alta | Con criticidad alta, el paso a producción siempre pide aprobación |
| Lenguaje, frameworks y comandos | Adaptador y perfiles de la herramienta |
| Rutas de riesgo | Motor de riesgo |
| Entornos y forma de desplegar | Estación S5 |
| Escalones de confianza | Qué se fusiona y qué se despliega sin persona |

Cada producto declara además sus datos fijos, que son obligatorios: país, moneda, zona horaria y público. Entran en el contexto de cada tarea, para que ningún agente los suponga.

### Requisitos de admisión de un producto

La fábrica acelera lo que encuentra: sobre un repo sin tests, acelera la producción de código que nadie puede verificar. Un producto entra cuando cumple esto:

- Está en Git, con una rama principal que se puede proteger.
- El build y los tests corren con un comando, y el CI está en verde.
- Tiene una suite que cubre sus zonas críticas. Si no la tiene, entra con techo en el escalón E1 y su primer pedido es armarla.
- Su forma de desplegar y de volver atrás está escrita y probada.
- Sus rutas de riesgo están declaradas.
- Tiene una memoria del proyecto inicial: arquitectura, convenciones y decisiones vigentes.

### Prioridad entre productos

Con varios productos y una sola persona, el límite es la atención, no la capacidad de los agentes.

- La prioridad entre productos la fija la persona en S1; el orquestador no la infiere.
- Un incidente grave en producción pasa delante de todo lo demás, de cualquier producto.
- El tope de trabajo en curso se reparte por producto para que uno no ocupe toda la línea.

## Roles

La fábrica define cuatro roles por las decisiones que toman; al empezar, los cuatro puede cumplirlos una sola persona, y cada uno puede pasar a otra persona sin cambiar el diseño.

| Rol | Decide | Dónde actúa |
| --- | --- | --- |
| Responsable de producto | Qué se construye y en qué orden: prioriza pedidos y aprueba especificaciones | S1 y S2 |
| Responsable técnico | Cómo se construye lo riesgoso: aprueba planes con arquitectura nueva y cambios de nivel 3 | S3 y S4 |
| Responsable de entrega | Qué llega a producción y qué se hace ante un incidente | S5 y S6 |
| Administrador de la fábrica | Cómo trabaja la fábrica: catálogo, escalones de confianza, auditoría semanal, versión de la herramienta | Piezas transversales |

Reglas:

- Cada entrada de la bandeja de decisiones indica qué rol debe resolverla. Con una sola persona eso sirve para ordenar; con equipo, para dirigir.
- Un rol se entrega a otra persona cuando sus decisiones son el cuello de botella medido, no antes.
- Con dos o más personas, quien aprueba un cambio de nivel 3 no es quien definió la tarea.
- Los agentes no tienen rol: ejecutan una estación y no aprueban nada.

## Agente neutral y límites de seguridad

Cada estación define un contrato, y cualquier agente que lo cumpla puede ocuparla; lo que el agente puede tocar lo fija la estación, no el agente.

### Contrato de una estación

| El agente recibe | El agente entrega |
| --- | --- |
| El artefacto de entrada | El artefacto de salida, en el formato de su plantilla |
| El contexto: memoria del producto y reglas de la estación | La evidencia: qué leyó y qué ejecutó |
| Los permisos: qué puede leer y escribir | Un estado: listo, bloqueado con motivo o necesita decisión |
| Los límites: tiempo, gasto e intentos | |

Las reglas de cada estación se escriben en un archivo de instrucciones de formato común, que cualquier agente lee. Cambiar de agente es cambiar el comando que lo invoca.

Las herramientas de revisión propias de cada agente, que corren en la máquina antes del PR, son opcionales: suman cuando funcionan y nunca son requisito. Si fallan o están apagadas, el trabajo sigue y decide la puerta.

Una duda del agente vuelve con su tipo. Quién la responde lo dice una tabla declarada en la sala: la persona, un revisor o una regla. El agente que pregunta no elige al destinatario, y una duda sin tipo va a la persona.

### Permisos por estación

| Estación | Puede leer | Puede escribir | No puede |
| --- | --- | --- | --- |
| S1 | Pedidos y catálogo | El pedido | Ver código de otros clientes |
| S2 | Repo y memoria del producto | La especificación | Aprobarla |
| S3 | Repo y especificación | El plan y las tareas | Cambiar la especificación |
| S4 | Repo del producto | Código en su rama de trabajo, fuera de rutas protegidas | Acceder a producción o a credenciales |
| S5 | Cambios fusionados | La versión y sus notas | Desplegar por su cuenta: despliega el proceso de entrega, con credenciales que el agente no ve |
| S6 | Errores y métricas, sin datos personales | Incidentes y pedidos | Modificar producción; solo puede pedir la vuelta atrás al proceso de entrega |

### Límites que valen en toda la línea

- **Entorno aislado por tarea**, con permisos mínimos.
- **Productor y revisor distintos.** En S2 y en S4, quien revisa no es el agente que produjo y, de ser posible, usa otro modelo.
- **Tope de gasto por tarea.** Al superarlo, la tarea escala en vez de seguir consumiendo.
- **El texto que viene de afuera es dato, no instrucción.** Una idea de un cliente, un error reportado o una página web pueden contener texto que intente dar órdenes al agente; la estación S1 lo trata como contenido a analizar.
- **Las acciones irreversibles siempre pasan por una persona:** borrar datos, migraciones destructivas, cambios en credenciales.
- **El agente de cada estación se elige con números:** resultado en el banco de pruebas y costo, por nivel de riesgo.

## Confianza por estación

Al inicio la persona aprueba en casi todas las puertas; cada aprobación puede volverse automática para lo de bajo riesgo cuando sus números lo respaldan, por producto y por estación.

| Estación | Aprobación humana al inicio | Qué puede volverse automático | Requisito (*valores iniciales*) |
| --- | --- | --- | --- |
| S1 | Prioridad de cada pedido | Nada: el orden de trabajo es decisión de producto (F1) | |
| S2 | Toda especificación | Las de corrección de errores con un caso que reproduce el fallo | 20 especificaciones de corrección seguidas aprobadas sin cambios |
| S3 | Todo plan | Los planes sin tareas de nivel 3 ni arquitectura nueva | 20 planes seguidos aprobados sin cambios, y ninguna tarea replanificada por un plan defectuoso en 30 días |
| S4 | Según el escalón | Lo que definen los escalones E0 a E3 del nivel 0 | Los del nivel 0 |
| S5 | Cada paso a producción | Las versiones que solo traen cambios de nivel 0 y 1, en productos de criticidad baja o media | 10 despliegues seguidos sin vuelta atrás, y la vuelta atrás automática probada |
| S6 | Todo incidente | La vuelta atrás ante pruebas de humo fallidas y la creación del pedido para incidentes leves | Desde el inicio |

Siempre con persona, en cualquier producto y con cualquier historial:

- Especificaciones de funcionalidad nueva.
- Cambios de nivel 3.
- Migraciones destructivas.
- Paso a producción en productos de criticidad alta.
- Incidentes graves.

Como en el nivel 0, un error escapado atribuible a una aprobación automática devuelve esa estación al modo con persona para ese producto.

### Dos modos de cumplimiento

Los escalones suponen que nadie puede fusionar sin que la puerta pase. Eso depende de que GitHub permita proteger la rama, y en repos privados del plan gratuito no lo permite. La fábrica detecta en qué situación está cada repo y lo informa en cada PR.

| | Modo «bloquea» | Modo «resguardo» |
| --- | --- | --- |
| Cuándo aplica | Repos públicos, o privados con un plan que permita proteger ramas | Repos privados en el plan gratuito |
| Quién hace cumplir el veredicto | GitHub | La fábrica, con cuatro resguardos |
| Techo de confianza | E3 | E1 |

Los cuatro resguardos: el agente no tiene permiso de escritura y propone desde una copia propia; fusiona solo la fábrica; cada commit de la rama base se audita contra el registro; y el modo se muestra en cada PR. El primero solo existe si el agente trabaja con una cuenta aparte, sin permiso de escritura; con una sola cuenta no rige.

En modo «resguardo» una persona con permiso de escritura puede fusionar a mano. Queda registrado, pero no se impide; por eso el techo es E1.

## Métricas de la fábrica

Ocho métricas, medidas por estación y por producto, indican dónde está el cuello de botella; las M1 a M7 del nivel 0 siguen midiendo la puerta del código.

| ID | Métrica | Cómo se calcula | Qué indica |
| --- | --- | --- | --- |
| MF1 | Tiempo de punta a punta | Desde el pedido aceptado hasta producción; mediana por nivel de riesgo | La velocidad real de la fábrica |
| MF2 | Espera de la persona | Tiempo que los artefactos pasan esperando una decisión, sobre MF1 | Si el límite es la atención humana |
| MF3 | Autonomía por estación | Artefactos que pasan la puerta sin persona, sobre el total | Cuánto delega ya cada estación |
| MF4 | Retrabajo | Artefactos devueltos por una estación posterior a la que los produjo | Qué puerta deja pasar trabajo defectuoso |
| MF5 | Errores escapados a producción | Incidentes por versión, con la estación que debió frenarlos | La calidad final |
| MF6 | Vueltas atrás | Despliegues revertidos, sobre el total | La solidez de la entrega |
| MF7 | Costo por cambio | Gasto de agentes y de CI por cambio fusionado | Si la autonomía sale más cara que el trabajo que ahorra |
| MF8 | Trabajo en curso | Artefactos por estación y antigüedad del más viejo | Dónde se acumula |

Cómo se usan:

- Se mejora una estación por vez: la que más espera acumula.
- La meta es bajar MF1 y subir MF3 sin que suban MF5 ni MF6.
- Si MF2 domina, no sirve sumar agentes ni subir topes: hay que reducir decisiones (confianza por estación) o repartir roles.
- Si MF4 señala a S2, el problema son las especificaciones, y ahí conviene invertir antes que en más controles de código.

## Orden de construcción

La fábrica se construye en siete etapas, empezando por la línea completa en versión manual sobre un solo producto (F7); el orquestador llega casi al final.

| Etapa | Qué se hace | Terminada cuando |
| --- | --- | --- |
| A. Línea manual | Plantillas de los siete artefactos, catálogo con un producto y memoria del proyecto. La persona hace de orquestador y lanza al agente de cada estación | Un pedido real recorrió S1 a S6 en el repo piloto y dejó sus siete artefactos enlazados |
| B. Puerta del código | Fases 1 y 2 del nivel 0: la herramienta verifica, bloquea y se mide | `bench` informa M1 y M2 en el repo piloto |
| C. Puertas de S1 a S3 | Validación de campos, controles de cada puerta y revisor de especificaciones | Una especificación con un criterio no comprobable queda frenada |
| D. Bandeja y tablero | Generados a partir de los artefactos y los registros | Todas las decisiones pendientes se ven en un solo lugar y el informe semanal sale solo |
| E. Entrega y operación | Proceso de despliegue con pruebas de humo y vuelta atrás; captura de errores que crea incidentes y pedidos | Un despliegue fallido en preproducción se revierte solo, y un error de producción aparece como pedido en S1 |
| F. Orquestador y autonomía | Toma automática de tareas con topes; fase 3 del nivel 0 | Una tarea de nivel 1 va de plan aprobado a producción sin persona |
| G. Más productos y roles | Segundo producto, primer producto de terceros, y reparto de roles cuando MF2 lo pida | Un producto de terceros recorre la línea aislado de los demás |

Notas:

- A y B pueden avanzar en paralelo: una es de proceso y la otra de herramienta.
- La etapa A ya da valor: ordena el trabajo y deja trazabilidad, aunque nada esté automatizado.
- Ninguna etapa automatiza una estación que todavía no se usó a mano.

La parte de solo lectura del orquestador puede adelantarse a la etapa A: no lanza ni escribe, así que no automatiza ninguna estación. La bandeja puede generarse apenas termina la etapa A, y la toma de tareas hasta el PR puede ir antes que el resto de la etapa F, con la etapa B medida y la bandeja en uso.

La [hoja de ruta](../roadmap.md) agrupa la construcción en cuatro fases, también nombradas con letras (A a D). No son las siete etapas de esta tabla: las fases de la hoja de ruta ordenan las tareas; las etapas de acá describen qué parte de la línea se automatiza.

## Decisiones

Las decisiones de quien adopta la fábrica (con qué agentes empezar, cómo se despliega, con qué herramienta se capturan los errores de producción y qué permite cada contrato cuando se trabaja para terceros) se toman por instalación y no forman parte de este diseño.

## Límites de este documento

- Los valores iniciales no están medidos.
- No cubre ventas, facturación ni atención al cliente.
- No estima plazos: dependen de cuánto se avance en los niveles 0 y 1.
