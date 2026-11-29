# Casos de teste

Para usar: aba Configurar > Importar JSON > escolher o arquivo.

- caso1-first-fit: P6 recusado por fragmentação externa
- caso2-best-fit: mesma carga com Best Fit, P7 recusado
- caso3-worst-fit: mesma carga com Worst Fit, P6 recusado
- caso4-compactacao: compacta depois do P6 ser recusado, aí o P6 entra
- caso5-particoes-fixas: partições de 100, 200, 256 e 340 KB (fragmentação interna)
- caso6-juntar-espacos: libera dois processos vizinhos e os espaços se juntam

Os arquivos erro-* servem para mostrar que a importação recusa arquivo errado.

Formato do arquivo:

```json
{
  "name": "Nome do caso",
  "expected": "O que deve acontecer",
  "totalMemory": 896,
  "partitionType": "dynamic",
  "algorithm": "first-fit",
  "events": [
    { "type": "allocate", "process": "P1", "size": 200 },
    { "type": "free", "process": "P1" },
    { "type": "compact" }
  ]
}
```

Para rodar os testes: `npm test`
