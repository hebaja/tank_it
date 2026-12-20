import StartGame, { StartTrainingGame, StartFullArenaGame } from './game/main';

const training = new URLSearchParams(window.location.search).get('training');

if (
    new URLSearchParams(window.location.search).get('fullTraining') === '1' ||
    new URLSearchParams(window.location.search).get('practice') === '1'
) {
    StartFullArenaGame('game-container');
} else if (training === '1') {
    StartTrainingGame('game-container');
} else {
    StartGame('game-container');
}
