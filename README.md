# MemSim — Simulador de Gerenciamento de Memória

Simulador de alocação de memória com os algoritmos **First Fit**, **Best Fit** e **Worst Fit**, em **partições variáveis** ou **partições fixas**. A sequência de eventos (alocar, liberar e compactar memória) é executada **passo a passo**, mostrando o mapa da memória, a decisão do algoritmo e as métricas de fragmentação, e os três algoritmos podem ser comparados lado a lado.

---

## Como rodar

### 1. Pré-requisitos

- **[Node.js](https://nodejs.org/) 22 ou mais recente** (testado no Node 22). Para conferir a versão instalada:

  ```bash
  node --version
  ```

- Um navegador atualizado (Chrome, Edge, Firefox ou Safari).

### 2. Instalar as dependências

Na pasta do projeto (a mesma do `package.json`):

```bash
npm install
```

Só é preciso fazer isso uma vez, ou de novo quando o `package.json` mudar.

### 3. Iniciar o servidor

```bash
npm run dev
```

O terminal deve mostrar:

```text
Server running at http://localhost:3000
```

O `npm run dev` usa `node --watch`: o servidor reinicia sozinho quando um arquivo do back-end (`server.js` ou `src/`) é alterado. Mudanças no front-end (`public/`) só precisam de um recarregamento da página (F5).

### 4. Abrir no navegador

Acesse **http://localhost:3000**. A aplicação abre na aba **Configurar**.

> ⚠️ **Não abra o `index.html` direto pelo arquivo (duplo clique).** Nesse modo o navegador bloqueia os scripts do app (ES modules) e nada funciona: as abas não respondem e "Partições fixas" não expande, por exemplo. Além disso, a simulação depende da API do servidor. Se isso acontecer, a própria página mostra um aviso com estas instruções.

### 5. Parar o servidor

No terminal onde ele está rodando, pressione **Ctrl + C**.

---

## Primeiros passos no simulador

1. Na aba **Configurar**, clique em **"Carregar Caso 1"** ou use **Importar JSON** para abrir um dos casos prontos de [`test-cases/`](test-cases/).
2. Confira a memória total, o modo de particionamento, o algoritmo e a sequência de eventos.
3. Clique em **"Iniciar simulação"** para executar passo a passo na aba **Simular**, ou em **"Comparar os 3 algoritmos"** para ver First, Best e Worst Fit lado a lado na aba **Comparar**.
4. Ao final, **"Ver resultados finais"** leva à aba **Resultados**.

Atalhos na aba Simular: **→** próximo passo · **←** passo anterior · **Espaço** reproduzir/pausar · **R** reiniciar.

---

## Casos de teste e testes automatizados

- [`test-cases/functional-tests/`](test-cases/functional-tests/): casos que cobrem os principais comportamentos, além de arquivos `error-*` que a importação deve recusar.
- [`test-cases/presentation-tests/`](test-cases/presentation-tests/): cenários pensados para a apresentação do sistema.
- O formato dos arquivos JSON está descrito em [`test-cases/README.md`](test-cases/README.md).

Para rodar os testes automatizados (usam o test runner nativo do Node, sem dependências extras):

```bash
npm test
```

---

## Estrutura do projeto

```text
Memory-Management-Simulator/
├── package.json
├── server.js               # Servidor Express: arquivos estáticos + POST /api/simulate
├── src/
│   └── algorithms.js       # Motor da simulação (algoritmos, fila, compactação, métricas)
│   └── ...                 # Outros arquivos auxiliares para o funcionamento do sistema
├── public/                 # Front-end (HTML + CSS + ES modules, sem framework)
│   ├── index.html
│   ├── css/                # global.css + um arquivo por aba
│   ├── js/                 # estado, navegação, validação, helpers + um arquivo por aba
│   └── assets/icons/       # ícones SVG
├── test-cases/             # casos prontos para importar (JSON)
└── tests/                  # testes automatizados (npm test)
```

## API

| Método | Rota | Uso |
|---|---|---|
| `POST` | `/api/simulate` | Executa a sequência de eventos com os algoritmos pedidos (usado pelas abas Simular, Comparar e Resultados) |
| `GET` | `/api/help` | Documentação rápida da API, com um exemplo de requisição |

---

## Problemas comuns

| Sintoma | Causa provável | Solução |
|---|---|---|
| Nada funciona e aparece o aviso "O simulador precisa ser aberto pelo servidor" | O `index.html` foi aberto direto pelo arquivo | Rode `npm run dev` e acesse http://localhost:3000 |
| `Error: Cannot find module 'express'` | Dependências não instaladas | Rode `npm install` |
| `Error: listen EADDRINUSE: address already in use :::3000` | Já existe um processo usando a porta 3000 (por exemplo, outro servidor do simulador esquecido aberto) | Feche o outro terminal ou encerre o processo e rode `npm run dev` de novo |
| `npm` não é reconhecido como comando | Node.js não instalado ou fora do PATH | Instale o Node.js e abra um terminal novo |
