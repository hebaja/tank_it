"""Inspect an evaluation trace without training or changing any model weights."""
import argparse
import json
from collections import Counter
from pathlib import Path


def analyze(trace):
    states={row['requestId']:row['result'] for row in trace['sent']}
    actions=Counter()
    labels=Counter()
    correct=Counter()
    for response in trace['received']:
        if response.get('type')!='action':
            continue
        action=response['action']
        if type(action) is not int or action not in range(6):
            raise ValueError('Trace contains an invalid action')
        result=states.get(response['requestId'])
        if result is None:
            raise ValueError('Trace action has no matching observation')
        actions[action]+=1
        teacher=result.get('info',{}).get('teacherAction')
        if type(teacher) is int and teacher in range(6):
            labels[teacher]+=1
            correct[teacher]+=int(teacher==action)
    total=sum(labels.values())
    return {'decisions':sum(actions.values()),'actions':dict(sorted(actions.items())),
            'teacher_agreement':sum(correct.values())/total if total else None,
            'per_teacher_action':{str(key):{'samples':labels[key],'correct':correct[key],
                                           'accuracy':correct[key]/labels[key]} for key in sorted(labels)}}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trace',type=Path)
    args=parser.parse_args()
    print(json.dumps(analyze(json.loads(args.trace.read_text())),indent=2))


if __name__=='__main__':
    main()
