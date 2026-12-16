import StartGame, { StartTrainingGame } from './game/main';

const training = new URLSearchParams(window.location.search).get('training');

if (training === '1') {
    StartTrainingGame('game-container');
} else {
    StartGame('game-container');
}
