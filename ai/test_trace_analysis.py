import unittest
from analyze_trace import analyze


class TraceAnalysisTests(unittest.TestCase):
    def test_aligns_labels_with_the_observation_before_the_action(self):
        trace={'sent':[{'requestId':1,'result':{'info':{'teacherAction':3}}},
                       {'requestId':2,'result':{'info':{'teacherAction':5}}}],
               'received':[{'type':'action','requestId':1,'action':3},
                           {'type':'action','requestId':2,'action':1},
                           {'type':'stop','requestId':3}]}
        report=analyze(trace)
        self.assertEqual(report['teacher_agreement'],.5)
        self.assertEqual(report['per_teacher_action']['5']['accuracy'],0)
        self.assertEqual(report['decisions'],2)

    def test_rejects_unmatched_or_out_of_range_actions(self):
        for response in ({'type':'action','requestId':7,'action':1},
                         {'type':'action','requestId':7,'action':6}):
            with self.assertRaises(ValueError):
                analyze({'sent':[],'received':[response]})


if __name__=='__main__':
    unittest.main()
