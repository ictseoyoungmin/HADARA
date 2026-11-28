"""Validate actual S7 CLI reports with independent Draft 2020-12 JSON Schema.

Inputs stay private. Platform inputs use the S6 [{schemaId, value, valid}]
capture format. Package inputs are complete generated reports. External inputs
may be individual JSON/.stdout files or an external verifier output directory.
Only contract IDs, counts, hashes and sanitized JSON pointers leave this process.
This checks structural contracts; release-origin policy and lifecycle semantics
remain separate checks in their owning verifiers.
"""

import argparse
import copy
import hashlib
import importlib.metadata
import json
from pathlib import Path
import sys


MAX_BYTES = 128 * 1024 * 1024
MAX_CASES = 10000
MAX_SAFE_INTEGER = 9007199254740991


class InputFailure(Exception):
    pass


class PrivateArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise InputFailure()


def digest(value):
    return "sha256:" + hashlib.sha256(value).hexdigest()


def encoded(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def reject_nonfinite(_value):
    raise InputFailure()


def read_json(filename):
    path = Path(filename)
    if not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise InputFailure()
    data = path.read_bytes()
    if len(data) > MAX_BYTES:
        raise InputFailure()
    return json.loads(data, parse_constant=reject_nonfinite), digest(data)


def public_property_names(value):
    names = set()
    if isinstance(value, dict):
        if isinstance(value.get("properties"), dict):
            names.update(value["properties"])
        for child in value.values():
            names.update(public_property_names(child))
    elif isinstance(value, list):
        for child in value:
            names.update(public_property_names(child))
    return names


def pointer(parts, property_names):
    tokens = []
    for part in parts:
        if isinstance(part, int):
            token = str(part)
        elif part in property_names:
            token = part
        else:
            token = "@" + digest(str(part).encode("utf-8"))
        tokens.append(token.replace("~", "~0").replace("/", "~1"))
    return "/" + "/".join(tokens)


def error_pointers(errors, property_names):
    paths = set()
    pending = list(errors)
    while pending and len(paths) < 32:
        error = pending.pop()
        paths.add(pointer(error.absolute_path, property_names))
        pending.extend(error.context)
    return sorted(paths)


def changed(case, route, replacement, valid):
    value = copy.deepcopy(case["value"])
    target = value
    for part in route[:-1]:
        target = target[part]
    target[route[-1]] = replacement
    return {"schemaId": case["schemaId"], "value": value, "valid": valid, "inputSha256": case["inputSha256"]}


def boundaries(cases):
    """Derive bounded contract probes from already valid actual observations."""
    compact = next((case for case in cases if case["schemaId"] == "hadara.project.workflow.v1"
                    and case["value"].get("detail") == "fast" and case["value"].get("summary", {}).get("tasks")), None)
    if compact:
        for route, value, valid in [
            (["detail"], "unknown-detail", False),
            (["summary", "selection"], "unknown-selection", False),
            (["summary", "taskCount"], MAX_SAFE_INTEGER, True),
            (["summary", "taskCount"], -1, False),
            (["summary", "taskCount"], MAX_SAFE_INTEGER + 1, False),
            (["summary", "snapshotDigest"], "sha256:short", False),
            (["summary", "tasks", 0, "revision"], 0, False),
            (["summary", "tasks", 0, "revision"], MAX_SAFE_INTEGER + 1, False),
            (["summary", "tasks", 0, "proofApplicability"], "unknown-proof", False),
            (["summary", "tasks", 0, "title"], "\U0001f642" * 65536, True),
            (["summary", "tasks", 0, "title"], "\U0001f642" * 65537, False),
        ]:
            yield changed(compact, route, value, valid)
        item = compact["value"]["summary"]["tasks"][0]
        yield changed(compact, ["summary", "tasks"], [item] * 100, True)
        yield changed(compact, ["summary", "tasks"], [item] * 101, False)

    package = next((case for case in cases if case["schemaId"] == "hadara.packageRecycle.v1"
                    and case["value"].get("package", {}).get("installedContentVerified") is True), None)
    if package:
        for field, value, valid in [
            ("source", "unknown-origin", False),
            ("tarballSha256", "sha256:short", False),
            ("tarballByteLength", 1, True),
            ("tarballByteLength", 0, False),
            ("installedContentDigest", "sha256:short", False),
            ("installedFileCount", 1, True),
            ("installedFileCount", 0, False),
            ("installedOriginVerified", "true", False),
            ("installedContentVerified", "true", False),
        ]:
            yield changed(package, ["package", field], value, valid)

    native = next((case for case in cases if case["schemaId"] == "hadara.publicLifecycleAcceptance.v1"
                   and case["value"].get("native")), None)
    if native:
        yield changed(native, ["native", "initialRevision"], 0, False)
        yield changed(native, ["native", "finalProofCount"], -1, False)
        yield changed(native, ["freshTerminalExecute", "writesExecuted"], -1, False)
        yield changed(native, ["freshTerminalExecute", "writeUnit"], "unknown-unit", False)

    registry = next((case for case in cases if case["schemaId"] == "hadara.packageRecycle.v1"
                     and case["value"].get("package", {}).get("source") == "registry"), None)
    if registry:
        for field, value in [("registryUrl", ""), ("registryTarballUrl", ""),
                             ("registryIntegrity", "sha512:invalid"), ("registryShasum", "0" * 39)]:
            yield changed(registry, ["package", field], value, False)

    smoke = next((case for case in cases if case["schemaId"] == "hadara.packageSmoke.v1"
                  and case["value"].get("source", {}).get("tarballSha256")), None)
    if smoke:
        yield changed(smoke, ["source", "tarballSha256"], "sha256:short", False)


def main():
    output_path = None
    report = {
        "schemaVersion": "hadara.s7.standard-schema-verification.v1",
        "validator": "jsonschema.Draft202012Validator",
        "counts": {"inputs": 0, "actualCases": 0, "boundaryCases": 0, "checks": 0, "passed": 0, "failed": 0,
                   "expectedValid": 0, "expectedInvalid": 0, "inputErrors": 0, "inputChanges": 0, "coverageErrors": 0},
        "inputSha256": [], "schemaIds": [], "observations": [],
    }
    try:
        from jsonschema import Draft202012Validator
        from referencing import Registry, Resource
        from referencing.jsonschema import DRAFT202012

        report["validatorVersion"] = importlib.metadata.version("jsonschema")
        report["verifierSha256"] = digest(Path(__file__).read_bytes())
        parser = PrivateArgumentParser(description=__doc__)
        parser.add_argument("--schemas", default=str(Path(__file__).resolve().parents[4] / "src" / "schemas"))
        parser.add_argument("--platform-cases", action="append", default=[], metavar="JSON")
        parser.add_argument("--package-smoke", action="append", default=[], metavar="JSON")
        parser.add_argument("--package-recycle", action="append", default=[], metavar="JSON")
        parser.add_argument("--external-command", action="append", default=[], metavar="JSON_OR_STDOUT")
        parser.add_argument("--external-commands", action="append", default=[], metavar="PRIVATE_DIRECTORY")
        parser.add_argument("--require-compact", action="store_true")
        parser.add_argument("--require-registry", action="store_true")
        parser.add_argument("--output", metavar="JSON")
        options = parser.parse_args()
        output_path = options.output
        schemas = {}
        schema_hashes = {}
        property_names = set()
        for filename in sorted(Path(options.schemas).glob("*.schema.json")):
            schema, sha = read_json(filename)
            Draft202012Validator.check_schema(schema)
            property_names.update(public_property_names(schema))
            for identifier in (schema.get("$id"), schema.get("x-hadara-schema-id")):
                if identifier:
                    if identifier in schemas and schemas[identifier] != schema:
                        raise InputFailure()
                    schemas[identifier] = schema
                    schema_hashes[identifier] = sha
        if not schemas:
            raise InputFailure()
        report["schemaInventorySha256"] = digest(encoded(schema_hashes))
        # A registry with only local resources never retrieves remote schemas.
        registry = Registry().with_resources((identifier, Resource.from_contents(schema, default_specification=DRAFT202012))
                                             for identifier, schema in schemas.items())
        validators = {identifier: Draft202012Validator(schema, registry=registry) for identifier, schema in schemas.items()}

        inputs = []
        inputs.extend(("cases", name) for name in options.platform_cases)
        inputs.extend(("hadara.packageSmoke.v1", name) for name in options.package_smoke)
        inputs.extend(("hadara.packageRecycle.v1", name) for name in options.package_recycle)
        inputs.extend((None, name) for name in options.external_command)
        for directory in options.external_commands:
            root = Path(directory)
            files = sorted(root.glob("*.stdout")) + sorted(root.glob("*/commands/*.stdout"))
            if not files:
                raise InputFailure()
            inputs.extend((None, name) for name in files)
        if not inputs:
            raise InputFailure()
        cases = []
        retained_inputs = []
        for kind, name in inputs:
            value, sha = read_json(name)
            retained_inputs.append((name, sha))
            report["inputSha256"].append(sha)
            report["counts"]["inputs"] += 1
            if kind == "cases":
                if not isinstance(value, list) or not value:
                    raise InputFailure()
                for case in value:
                    if not isinstance(case, dict) or not isinstance(case.get("valid"), bool) or "value" not in case:
                        raise InputFailure()
                    cases.append({"schemaId": case.get("schemaId"), "value": case["value"], "valid": case["valid"], "inputSha256": sha})
            else:
                if not isinstance(value, dict):
                    raise InputFailure()
                cases.append({"schemaId": kind or value.get("schemaVersion"), "value": value, "valid": True, "inputSha256": sha})
            if len(cases) > MAX_CASES:
                raise InputFailure()

        # Recycle permits additional report data. Its lifecycle owner validates
        # this actual nested value against its separate published contract.
        cases.extend({"schemaId": "hadara.publicLifecycleAcceptance.v1",
                      "value": case["value"]["terminalLifecycle"], "valid": True,
                      "inputSha256": case["inputSha256"]}
                     for case in list(cases)
                     if case["schemaId"] == "hadara.packageRecycle.v1" and case["valid"]
                     and isinstance(case["value"], dict) and "terminalLifecycle" in case["value"])
        if len(cases) > MAX_CASES:
            raise InputFailure()

        seen_ids = set()
        valid_actual = []

        def verify(case):
            identifier = case["schemaId"]
            if not isinstance(identifier, str) or identifier not in validators:
                report["counts"]["inputErrors"] += 1
                return False
            seen_ids.add(identifier)
            report["schemaIds"] = sorted(seen_ids)
            errors = list(validators[identifier].iter_errors(case["value"]))
            observed = not errors
            passed = observed == case["valid"]
            report["counts"]["checks"] += 1
            report["counts"]["passed" if passed else "failed"] += 1
            report["counts"]["expectedValid" if case["valid"] else "expectedInvalid"] += 1
            report["observations"].append({
                "schemaId": identifier, "inputSha256": case["inputSha256"], "valueSha256": digest(encoded(case["value"])),
                "counts": {"expectedValid": int(case["valid"]), "observedValid": int(observed), "passed": int(passed), "errors": len(errors)},
                "errorPaths": error_pointers(errors, property_names),
            })
            return observed

        report["counts"]["actualCases"] = len(cases)
        for case in cases:
            if verify(case) and case["valid"]:
                valid_actual.append(case)
        compact_count = sum(case["schemaId"] == "hadara.project.workflow.v1" and case["value"].get("detail") == "fast"
                            and bool(case["value"].get("summary", {}).get("tasks")) for case in valid_actual)
        registry_count = sum(case["schemaId"] == "hadara.packageRecycle.v1" and case["value"].get("package", {}).get("source") == "registry" for case in valid_actual)
        report["counts"]["compactReports"] = compact_count
        report["counts"]["registryReports"] = registry_count
        report["counts"]["coverageErrors"] = int(options.require_compact and not compact_count) + int(options.require_registry and not registry_count)
        for case in boundaries(valid_actual):
            report["counts"]["boundaryCases"] += 1
            verify(case)
        for filename, original_sha in retained_inputs:
            _, current_sha = read_json(filename)
            report["counts"]["inputChanges"] += int(current_sha != original_sha)
    except Exception:
        # Do not serialize exception messages: parsers/resolvers include values and filesystem paths.
        report["counts"]["inputErrors"] += 1
    if output_path:
        try:
            Path(output_path).write_text(json.dumps(report, ensure_ascii=True, indent=2) + "\n", encoding="utf-8")
        except Exception:
            report["counts"]["inputErrors"] += 1
    print(json.dumps(report, ensure_ascii=True, indent=2))
    counts = report["counts"]
    return int(not counts["checks"] or any(counts[name] for name in ("failed", "inputErrors", "inputChanges", "coverageErrors")))


if __name__ == "__main__":
    sys.exit(main())
