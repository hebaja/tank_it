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

| Etapa | Conteúdo                                              | Situação         |
| ----- | ----------------------------------------------------- | ---------------- |
| 1.1   | Inventário, decisões e roteiro                        | Concluída        |
| 1.2   | Episódios, recompensa, estado final e reset no Phaser | Em implementação |
| 1.3   | Protocolo validado entre jogo e Python                | Pendente         |
| 2.1   | Replay buffer e atualização DQN                       | Pendente         |
| 2.2   | Treino, checkpoint e retomada dos pesos               | Pendente         |
| 3.1   | Avaliação sem aprendizado e comparação aleatória      | Pendente         |
| 3.2   | Testes integrados, comandos e evidências              | Pendente         |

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

Em implementação. Registro de arquivos e validação será atualizado junto da entrega.

## 1.3 Protocolo jogo/Python

Planejado: `reset` fornece observação inicial; `step_result` fornece `StepResult`.
Python responde `action`, `reset` ou `stop`, sempre ecoando o identificador recebido.
Resultados finais são processados antes de qualquer reset, sem ligar episódios distintos.

## 2.1 Aprendizado DQN

Planejado: transição `(estado, ação, recompensa, próximo estado, terminal, corte)`.
Alvo: `recompensa + gamma × max(Q_alvo(próximo_estado))` apenas quando não terminal.
Não remover bootstrap só porque houve corte externo de tempo.

Referências técnicas:

- [Tutorial DQN do PyTorch](https://docs.pytorch.org/tutorials/intermediate/reinforcement_q_learning.html).
- [Terminação e truncamento no Gymnasium](https://gymnasium.farama.org/tutorials/gymnasium_basics/handling_time_limits/).

## 2.2 Execução e persistência

Pendente. Checkpoints guardarão pesos e estado do otimizador; a memória de experiências
continua em RAM e não deve ser confundida com uma retomada idêntica de toda a simulação.

## 3.1 Avaliação

Pendente. Rodar episódios com política gulosa e política aleatória no mesmo cenário,
registrando vitórias, derrotas, cortes, retorno e número de passos. Uma comparação curta
é evidência funcional, não prova estatística de aprendizado/generalização.

## 3.2 Validação e operação

Pendente. Documentar comandos executáveis, testes automatizados, prova com navegador
e todas as limitações restantes. Não fazer push nem incluir artefatos de treino no Git.
