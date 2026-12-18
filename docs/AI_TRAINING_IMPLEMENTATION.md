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
| 3.2   | Testes integrados, comandos e evidências              | Pendente  |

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

Pendente. Documentar comandos executáveis, testes automatizados, prova com navegador
e todas as limitações restantes. Não fazer push nem incluir artefatos de treino no Git.
