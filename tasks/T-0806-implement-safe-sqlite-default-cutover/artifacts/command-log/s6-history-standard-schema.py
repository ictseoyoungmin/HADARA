"""Independently validate the exact S6 historical report contract cases.

Generate the input with HADARA_HISTORY_SCHEMA_CASES set while running
tests/unit/operational-legacy-history.test.ts, then pass that JSON file here.
This verification uses the installed standard validator, outside HADARA's
runtime schema implementation. It introduces no product runtime dependency.
"""

import importlib.metadata
import json
from pathlib import Path
import sys
import warnings

warnings.filterwarnings("ignore", category=DeprecationWarning)
from jsonschema import Draft202012Validator, RefResolver

schemas = {}
for filename in Path("src/schemas").glob("*.schema.json"):
    schema = json.loads(filename.read_text())
    for key in (schema.get("$id"), schema.get("x-hadara-schema-id")):
        if key:
            schemas[key] = schema

cases = json.loads(Path(sys.argv[1]).read_text())
observations = []
for case in cases:
    schema = schemas[case["schemaId"]]
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(
        schema, resolver=RefResolver.from_schema(schema, store=schemas)
    )
    errors = list(validator.iter_errors(case["value"]))
    observed = not errors
    observations.append(
        {
            "name": case["name"],
            "schemaId": case["schemaId"],
            "expectedValid": case["valid"],
            "observedValid": observed,
            "passed": observed == case["valid"],
            "errorPaths": ["/" + "/".join(map(str, error.absolute_path)) for error in errors[:4]],
        }
    )

result = {
    "validator": "jsonschema.Draft202012Validator",
    "version": importlib.metadata.version("jsonschema"),
    "cases": len(observations),
    "passed": sum(item["passed"] for item in observations),
    "observations": observations,
}
print(json.dumps(result, ensure_ascii=False, indent=2))
sys.exit(0 if result["passed"] == result["cases"] else 1)
