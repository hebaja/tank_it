"""Inference-only compatibility entry. Use train.py for gradient updates."""

from runner import main

if __name__ == '__main__':
    main('infer')
