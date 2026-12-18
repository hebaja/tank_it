import unittest

import torch

from model import TankBrain


class ModelTests(unittest.TestCase):
    def test_six_sensors_produce_six_finite_action_values(self):
        brain = TankBrain()
        with torch.no_grad():
            values = brain(torch.tensor([0., 0., 0.93, 1., 0., 0.]))
        self.assertEqual(tuple(values.shape), (6,))
        self.assertTrue(torch.isfinite(values).all())
        self.assertIn(values.argmax().item(), range(6))
        self.assertEqual(sum(parameter.numel() for parameter in brain.parameters()), 1478)

    def test_output_is_linear_and_can_represent_negative_values(self):
        brain = TankBrain()
        with torch.no_grad():
            for parameter in brain.parameters():
                parameter.zero_()
            brain.output.bias.fill_(-2)
            values = brain(torch.zeros(6))
        torch.testing.assert_close(values, torch.full((6,), -2.))


if __name__ == '__main__':
    unittest.main()
