# IA dos tanques — roteiro de implementação e validação

Atualizado em: 18/12/2026.

## Objetivo e limites

Completar o treino local DQN em PyTorch sobre o Phaser real, sem depender do
backend C#, SignalR ou banco. Arquitetura preservada: **6 → 32 → 32 → 6**.
O primeiro cenário usa agente azul e alvo vermelho **parado**, nos pontos do mapa,
sem paredes internas, óleo ou barris. Não representa ainda um adversário competitivo.
Não se promete aprendizado só porque o programa executa: avaliação mede o resultado.

Este arquivo registra o que mudou, onde e por quê, no estilo do roteiro do radixbot.
Cada entrega relevante inclui código, testes, atualização deste registro e commit.
Mensagens de erro e logs de execução são em inglês; explicações são em português.

## Situação das etapas

| Etapa | Conteúdo                                              | Situação  |
| ----- | ----------------------------------------------------- | --------- |
| 1.1   | Inventário, decisões e roteiro                        | Concluída |
| 1.2   | Episódios, recompensa, estado final e reset no Phaser | Concluída |
| 1.3   | Protocolo validado entre jogo e Python                | Concluída |
| 2.1   | Replay buffer e atualização DQN                       | Concluída |
| 2.2   | Treino, checkpoint e retomada dos pesos               | Concluída |
| 3.1   | Avaliação sem aprendizado e comparação aleatória      | Concluída |
| 3.2   | Testes integrados, comandos e evidências              | Concluída |

## 1.1 Inventário e decisões

**Entrada:** cena envia observações e executa ações continuamente por janelas de
aproximadamente 100 ms; não existem resultados, reset ou otimização dos pesos.

**Criado:** `docs/AI_TRAINING_IMPLEMENTATION.md` (este roteiro).

**Decisões:**

- Reutilizar `StepResult` e `Experience`, preservando `endedByDestruction` e
  `timeLimitReached`. Recompensas iniciais: vitória +50, derrota -50, demais 0.
- Limite externo de passos por episódio (padrão 300). Destruição é terminal;
  corte por tempo permite bootstrap no DQN. Falha de transporte aborta, não vira derrota.
- Uma decisão pendente por vez, com identificador, episódio e passo para detectar
  respostas duplicadas/atrasadas. Capturar sensores terminais antes de destruir objetos.
- Reiniciar objetos da arena, não reconectar WebSocket nem recriar mapa/colliders.
- Manter seis sensores e alvo parado. Não adicionar recompensas por mirar ou atirar
  que poderiam esconder falta de aprendizado do objetivo real.
- Rede principal + rede-alvo, replay em RAM, epsilon-greedy, Huber loss, Adam e
  clipping de gradientes. Avaliação não altera memória, pesos ou epsilon.
- Métricas em JSONL, checkpoints locais fora do Git. Carregar somente arquivos
  confiáveis e verificar compatibilidade antes de usar.

**Verificação inicial:** árvore de trabalho limpa. A skill `codebase-memory` foi
consultada; índice de 27/10 está desatualizado para estes arquivos. A implementação
é baseada na leitura direta do código atual, sem tratar o grafo como prova de cobertura.

## 1.2 Episódios no Phaser

**Alterados:**

- `frontend/game/src/game/contracts.ts`: observação/ação e envelope `TrainingMessage`.
- `frontend/game/src/game/scenes/TrainingScene.ts`: resultado por ação, snapshot antes da destruição,
  +50/-50, corte por passos, publicação após física (`POST_UPDATE`) e recriação dos tanques/munição.
- `frontend/game/src/game/scenes/TrainingScene.test.ts`: substitui testes do ciclo antigo por
  cenários do protocolo novo, resultados finais, reset, tempo, limpeza e mensagens inválidas.
- `frontend/game/src/game/objects/Projectile.ts`: remove listener de bordas ao destruir, evitando
  acúmulo entre tiros/episódios; preserva movimento multiplayer.
- `frontend/game/src/game/objects/Projectile.test.ts`: testa remoção do mesmo callback registrado.

**Fluxo:** janela de ação dura aproximadamente 100 ms de cena, arredondada aos frames
(não é simulador determinístico de passo fixo). Após física envia um resultado, depois espera
pausado. Em término/corte aceita apenas `reset` ou `stop`. O reset limpa grupos, sem duplicar
mapa/colliders/socket, e restaura tanques e munição. `episodeSteps` na URL altera o padrão 300
para testes (inteiro entre 1 e 10000).

O inimigo não atira: -50 é implementado/testado, mas não ocorre naturalmente contra esse alvo.

## 1.3 Protocolo jogo/Python

**Criados:** `ai/protocol.py`, `ai/test_protocol.py`.
**Alterado:** `ai/server.py`; este documento acompanha as etapas 1.2 e 1.3.

`reset` fornece observação inicial; `step_result` fornece `StepResult`.
Python responde `action`, `reset` ou `stop`, sempre ecoando o identificador recebido.
Resultados finais são processados antes de qualquer reset, sem ligar episódios distintos.

Cada pedido contém `requestId`, `episode`, `step`, `type` e `result`. Python rejeita sensores
não finitos, flags inválidas, reset com recompensa e mensagens fora de sequência. Falhas de
transporte abortam sem inventar transição. Atualizar navegador e servidor juntos.

**Validação:** 103 testes do jogo e 5 testes Python de protocolo passaram. A contagem do jogo
mudou por substituição dos testes do protocolo antigo. TypeScript/lint fazem parte do fechamento.

## 2.1 Aprendizado DQN

**Criados:** `ai/replay_buffer.py`, `ai/agent.py`, `ai/test_agent.py`, `ai/requirements.txt`.
**Alterados:** `.gitignore` (artefatos locais) e este roteiro.

Transição `(estado, ação, recompensa, próximo estado, terminal, corte)`.
Alvo: `recompensa + gamma × max(Q_alvo(próximo_estado))` apenas quando não terminal.
Não remover bootstrap só porque houve corte externo de tempo.

**Funções centrais:** `ReplayBuffer.push/sample`, `DQNAgent.select_action/targets/learn`.
Seleção usa `no_grad`; aprendizado usa `backward` e `optimizer.step`. Rede-alvo sem
gradientes sincroniza a cada 200 atualizações. Warmup 256, lote 64, capacidade 20000,
gamma 0.99, Adam 0.001, epsilon 1.0 → 0.05 em 10000 decisões. São valores iniciais,
não hiperparâmetros já calibrados para o jogo. Sensores são copiados ao entrar no replay.

**Checkpoint:** `save` troca arquivo temporário atomicamente; `load` usa `weights_only=True`,
valida versão/arquitetura e restaura redes, Adam, configuração e contadores. Replay e estados
dos geradores aleatórios não são persistidos: retomada não reproduz trajetória bit a bit.

**Validação:** 13 testes Python passaram (8 de agente/replay e 5 de protocolo), incluindo
mudança real de pesos, sincronização da rede-alvo, warmup, preservação da avaliação,
round-trip de checkpoint e alvo numérico distinto para terminação versus corte.

Referências técnicas:

- [Tutorial DQN do PyTorch](https://docs.pytorch.org/tutorials/intermediate/reinforcement_q_learning.html).
- [Terminação e truncamento no Gymnasium](https://gymnasium.farama.org/tutorials/gymnasium_basics/handling_time_limits/).

## 2.2 Execução e persistência

**Criados:** `ai/session.py`, `ai/runner.py`, `ai/train.py`, `ai/test_session.py`.
**Alterados:** `ai/server.py` e este roteiro.

`TrainingSession.handle` une o resultado da ação anterior à observação guardada,
alimenta replay/otimizador apenas em modo treino e decide `action/reset/stop`.
`runner.run` limita episódios, aceita só um navegador, grava métricas JSONL por episódio,
salva checkpoint a cada cinco episódios e ao sair (inclusive interrupção), e escreve resumo.
Diretório de execução deve ser novo: evita sobrescrever experimentos anteriores.
O servidor encerra ao concluir; nenhuma reconexão automática transforma execução interrompida
em continuação silenciosa. Falha de mensagem/conexão sai com erro, mantendo dados completos.

`server.py` permanece como entrada de inferência, agora usando o mesmo protocolo da sessão.
`train.py` liga exploração e aprendizado. `--checkpoint` restaura pesos/Adam/contadores,
mas começa replay vazio e novas tentativas; não promete retomada exata de aleatoriedade.
O agente aguarda novo warmup da memória após carregar.

**Métricas:** `episodes.jsonl` contém política, retorno, passos, vitória/derrota/corte,
epsilon, loss média (vazia antes do warmup), contador de updates e ambiente.
`summary.json` agrega taxa de vitória, retorno/passos médios e `updates_during_run`.

**Validação:** testes de sessão confirmam que a experiência corresponde à ação enviada,
resultado terminal entra antes do reset e mensagens inválidas não entram na memória.
Treino real no Chrome: três episódios de quatro passos, 12 transições, nove updates,
checkpoint gravado. Episódios tão curtos só verificam a integração; todos tiveram retorno 0.

## 3.1 Avaliação

**Criado:** `ai/evaluate.py`.
**Reutilizados/alterados nesta entrega:** `ai/session.py`, `ai/runner.py`,
`ai/test_session.py`, `ai/server.py` e este roteiro.

`evaluate.py --policy compare` roda N episódios aleatórios e depois N gulosos no mesmo
cenário de spawn fixo, sem inserir replay, avançar epsilon ou atualizar parâmetros.
Política gulosa/comparação exige checkpoint; aleatória pode rodar sem ele.
O jogo precisa usar a mesma URL/configuração nos dois grupos. A seed controla Python,
não torna a física de browser determinística. Não há generalização para outros mapas implícita.

**Validação:** comparação real no Chrome com dois episódios por política, quatro passos
cada. Ambas tiveram retorno 0 (teste funcional curto), `updates_during_run = 0` e hash do
checkpoint preservado. Testes Python também comparam parâmetros antes/depois da avaliação.
O registro da verificação final e comandos estão na etapa 3.2.

## 3.2 Validação e operação

**Criado:** `ai/browser_smoke.mjs` (navegador headless isolado, sem pacote npm adicional).
**Alterados:** `ai/test_model.py` (vira teste automatizado sem executar inferência ao importar),
`frontend/game/src/game/scenes/TrainingScene.ts` (identifica cenário e limite em `info`)
e este roteiro.

### 3.2.1 Fluxo completo para leitura do código

1. `TrainingScene.create` monta arena, grupos, tanques e colisores; ao fim do CREATE conecta.
2. `sendResult('reset', ...)` envia observação limpa e fica pausada.
3. `TrainingSession.handle` valida sequência, seleciona ação e guarda estado/ação pendentes.
4. `receiveCommand` aceita apenas resposta com o identificador atual, retoma e aplica ação.
5. `update` mantém movimento/giro; tiro é único na decisão. O timer fecha a janela.
6. `finishAction/publishStep` espera a física finalizar, incrementa passo e envia `StepResult`.
7. Python combina resultado com estado/ação anteriores, insere experiência e chama `learn`
   (somente no modo treino e depois do warmup).
8. Se terminou: registra métricas, responde `reset` ou `stop`. Caso contrário, próxima ação.
9. `resetEpisode` destrói tiros/tanques e recria munição/posições, mantendo mapa, colliders e socket.

### 3.2.2 Preparar ambiente e executar

Todos os comandos abaixo partem da raiz do repositório. Python 3.12 e Node 22+.
Use a `.venv` do projeto. Para instalar em um ambiente novo:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/bin/python -m pip install -r ai/requirements.txt
```

O arquivo de dependências aceita faixas compatíveis; não é um lockfile integral.
Ambiente verificado: PyTorch 2.15.0+cpu e websockets 17.4. GPU não é necessária.
Use o Yarn do repositório: o `yarn` global desta máquina pode ser um programa Python
diferente do gerenciador Node.

**Terminal 1 — Vite (sem precisar subir API ou banco):**

```bash
./node_modules/.bin/yarn --cwd frontend/game dev-nolog --host 127.0.0.1 --port 5178 --strictPort
```

**Terminal 2 — treinamento:**

```bash
.venv/bin/python ai/train.py --episodes 100 --run-dir ai/runs/first-training
```

Abrir `http://127.0.0.1:5178/?training=1` no navegador. O servidor usa somente
`127.0.0.1:8765`; não iniciar treino e avaliação simultaneamente na mesma porta.
Manter a aba visível para evitar throttling do navegador. Sem `training=1` o jogo normal
é preservado. O servidor aguarda conexão por 120 s e mensagens por 60 s; o navegador
aguarda resposta por 5 s. Todos são limites de transporte, não recompensas negativas.

Saídas: `ai/runs/first-training/episodes.jsonl`, `summary.json`, `checkpoint.pt`.
Use outro diretório em cada execução. Para interromper: Ctrl+C no Python; para nova
execução reinicie servidor e recarregue a página. Se a conexão falhar, a cena para.

**Retomar pesos (nova memória e novas tentativas):**

```bash
.venv/bin/python ai/train.py --checkpoint ai/runs/first-training/checkpoint.pt --episodes 100 --run-dir ai/runs/continued-training
```

`--checkpoint` usa a configuração salva, inclusive lote/warmup/seed. Alterações desses
argumentos não substituem a configuração do checkpoint. Seed da sessão aleatória da
avaliação é independente, definida por `--seed`.

**Comparar política aleatória com o checkpoint, sem treinar:**

```bash
.venv/bin/python ai/evaluate.py --checkpoint ai/runs/first-training/checkpoint.pt --policy compare --episodes 20 --run-dir ai/runs/first-evaluation
```

Recarregar a mesma URL do jogo. Executa 20 episódios aleatórios e 20 gulosos.
`--policy greedy` avalia só o modelo; `--policy random` dispensa checkpoint.
`summary.json` deve informar `updates_during_run: 0`. Não comparar corridas com
valores diferentes de `episodeSteps` como se fossem o mesmo ambiente.

Para apenas observar a rede sem aprendizado:

```bash
.venv/bin/python ai/server.py --checkpoint ai/runs/first-training/checkpoint.pt --episodes 10
```

Sem checkpoint, `server.py` usa pesos iniciais não treinados. Não é uma IA pronta.

### 3.2.3 Testes e reprodução do smoke

```bash
.venv/bin/python -m unittest discover -s ai -p 'test_*.py' -v
./node_modules/.bin/yarn --cwd frontend/game test
./node_modules/.bin/yarn --cwd frontend/game typecheck
```

Smoke curto para integração (Vite já iniciado e diretório de saída ainda inexistente):

```bash
.venv/bin/python ai/train.py --episodes 3 --batch-size 4 --learning-starts 4 --run-dir ai/runs/smoke-train
```

Em outro terminal:

```bash
node ai/browser_smoke.mjs 'http://127.0.0.1:5178/?training=1&episodeSteps=4'
```

Requer Chrome/Chromium instalado; `BROWSER_BIN` pode selecionar o executável.
`CHROME_NO_SANDBOX=1` é opção **somente** para ambiente de teste isolado que exija isso,
não uma recomendação para navegar normalmente. O smoke usa perfil temporário separado,
intercepta só mensagens da IA e encerra seu próprio navegador. Aguarda `stop` por até 60 s;
foi feito para execuções curtas, não para acompanhar os 100 episódios padrão.

### 3.2.4 Evidências obtidas em 18/12/2026

| Verificação                                          | Resultado                                                                             | Interpretação                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Treino no Chrome, 3 episódios × 4 passos             | 12 transições, 9 updates, 3 cortes, retorno 0                                         | Atualização e reset funcionam; não demonstra desempenho aprendido.          |
| Avaliação do checkpoint, 2 aleatórios + 2 gulosos    | 16 passos, 4 cortes, 0 updates adicionais                                             | Avaliação não treina.                                                       |
| Hash do checkpoint antes/depois da avaliação         | SHA-256 `0f799f09c4807af905df4c0d5c9ace358e85c81f379d860b4e64105e387ebf0e` preservado | Arquivo de entrada não foi modificado.                                      |
| Fixture determinística que sempre atira, 2 episódios | 2 vitórias, +50 cada, 39 passos no total, sem exceções                                | Tiro, recompensa terminal e reset funcionam; fixture **não foi aprendida**. |
| Python                                               | 19 testes automatizados                                                               | Modelo, replay, DQN, protocolo e sessão.                                    |
| Jogo                                                 | 103 testes automatizados                                                              | Inclui episódios e regressão do listener de projétil.                       |

Também passaram TypeScript dos dois frontends, ESLint dos arquivos TypeScript alterados,
Prettier, verificação de whitespace e build de produção do jogo. Backend C# não foi alterado;
não foram executadas migrations nem iniciados banco/API. Os processos temporários de teste
foram encerrados. Nenhum push foi feito.

Os artefatos de verificação ficam em `ai/runs/verification-*-20261218`, ignorados pelo Git.
Eles não são entregues como um modelo treinado de produção. Loss menor não basta:
acompanhar principalmente retorno/vitórias contra a referência aleatória em corridas maiores.

### 3.2.5 Limitações e próximos experimentos (não pendências de infraestrutura)

- Não foi feito treino longo nem demonstrada superioridade sobre política aleatória.
- Alvo parado e spawn azul/vermelho fixo: memorizar esse duelo não é generalizar para
  quatro posições, mapas com obstáculos ou adversário móvel.
- Seis sensores não informam tiros em voo, distância às paredes ou progresso da recarga;
  o agente observa apenas parte do estado real. Experimentos mais complexos exigem sensores novos
  e um novo modelo/checkpoint compatível, não reutilização cega dos pesos atuais.
- Recompensa esparsa: vários episódios podem não gerar acerto. Não confundir ausência
  de vitórias iniciais com bug; verificar tempo de episódio, exploração e métricas.
- Simulação roda no browser, em tempo aproximadamente real; janelas são arredondadas a frames,
  e a física não é determinística. Não há aceleração headless massiva nem self-play.
- Corte de tempo externo permite bootstrap; destruição não. Derrota é testada, mas
  inimigo parado não atira. Recompensas de óleo/barris/interceptação ficaram fora deste MVP.
- Checkpoint não inclui replay/estado aleatório, portanto não é uma retomada exata.
- WebSocket é ferramenta **local** sem autenticação para desenvolvimento. Não expor a porta
  publicamente. Implantação online/ONNX/multiplayer não faz parte deste ciclo de treino.

## Inventário consolidado desta task

**Criados:** `docs/AI_TRAINING_IMPLEMENTATION.md`, `ai/protocol.py`, `ai/test_protocol.py`,
`ai/replay_buffer.py`, `ai/agent.py`, `ai/test_agent.py`, `ai/requirements.txt`, `ai/session.py`,
`ai/runner.py`, `ai/train.py`, `ai/evaluate.py`, `ai/test_session.py`, `ai/browser_smoke.mjs`.

**Alterados:** `.gitignore`, `ai/server.py`, `ai/test_model.py`,
`frontend/game/src/game/contracts.ts`, `frontend/game/src/game/scenes/TrainingScene.ts`,
`frontend/game/src/game/scenes/TrainingScene.test.ts`, `frontend/game/src/game/objects/Projectile.ts`,
`frontend/game/src/game/objects/Projectile.test.ts`.

`ai/model.py`, `ai/experience.py`, entradas do jogo, Tank e backend C# foram reutilizados
sem alteração nesta task. O detalhamento por etapa acima explica cada arquivo e sua validação.

## Registro de commits

- `88ebecc`: etapa 1.1 — roteiro e decisões iniciais.
- `b9455d5`: etapas 1.2/1.3 — episódios, recompensa, reset e protocolo.
- `ea3aacb`: etapa 2.1 — replay, DQN, checkpoints e testes.
- `3efd697`: etapas 2.2/3.1 — execução limitada, métricas e avaliação.
- A etapa 3.2 é entregue no commit deste registro, com smoke reproduzível, teste do modelo
  e evidências. Os artefatos de execução permanecem locais e ignorados.
