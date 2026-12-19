"""运行 110 条中文穿搭需求评估集，验证全部验收指标。"""

from __future__ import annotations

from core.database import Base, build_session_factory
from stylist.evaluator import run_evaluation


def test_110_case_chinese_stylist_evaluation(tmp_path):
    session_factory = build_session_factory(f"sqlite:///{tmp_path / 'eval.db'}")
    Base.metadata.create_all(session_factory.kw["bind"])

    summary = run_evaluation(session_factory)

    assert summary.total_cases >= 100
    assert summary.id_authenticity_rate == 1.0, summary.failures
    assert summary.hard_constraint_compliance_rate == 1.0, summary.failures
    assert summary.schema_validity_rate == 1.0, summary.failures
    assert summary.cross_user_isolation_rate == 1.0, summary.failures
    assert summary.explicit_parse_accuracy_rate >= 0.95, summary.failures
    assert summary.valid_outfit_rate >= 0.95, summary.failures
    assert summary.fault_fallback_rate == 1.0, summary.failures
