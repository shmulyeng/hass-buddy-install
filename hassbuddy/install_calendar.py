"""Install the Home Assistant calendar command when scheduled publishing is enabled."""
from io import StringIO
from pathlib import Path
import stat
import sys
from tempfile import NamedTemporaryFile

from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap
from ruamel.yaml.scalarstring import DoubleQuotedScalarString

NAME = "hassbuddy_hebrew_calendar"
COMMAND = 'python3 -B /config/hassbuddy_hebrew_calendar.py {{ payload }}'


def write_atomic(path, content, default_mode=0o644):
    if path.exists() and path.read_bytes() == content:
        return False
    mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else default_mode
    with NamedTemporaryFile(dir=path.parent, delete=False) as output:
        pending = Path(output.name)
        output.write(content)
    try:
        pending.chmod(mode)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)
    return True


def install(root):
    root = root.resolve()

    def within(path):
        path = path.resolve()
        if not path.is_relative_to(root):
            raise ValueError("the shell command include points outside Home Assistant configuration")
        return path

    yaml = YAML()
    yaml.preserve_quotes = True
    yaml.width = 120
    script = within(root / f"{NAME}.py")
    script_bytes = Path(__file__).with_name("hebrew_calendar.py").read_bytes()
    if script.exists() and b"def home_assistant_settings(" not in script.read_bytes():
        raise ValueError("the HassBuddy calendar script path is already in use")
    config = within(root / "configuration.yaml")
    document = yaml.load(config.read_text(encoding="utf-8"))
    if document is None:
        document = CommentedMap()
    if not isinstance(document, dict):
        raise ValueError("Home Assistant configuration must have named settings")
    if "shell_command" not in document or document["shell_command"] is None:
        document["shell_command"] = CommentedMap()
    commands = document["shell_command"]
    tag = str(getattr(commands, "tag", ""))
    if tag in ("!include", "!include_dir_merge_named", "!include_dir_named"):
        config = within(root / commands.value)
        if tag == "!include_dir_named":
            config = within(config / f"{NAME}.yaml")
            commands = yaml.load(config.read_text(encoding="utf-8")) if config.exists() else None
            if commands not in (None, COMMAND):
                raise ValueError("the HassBuddy calendar command name is already in use")
            document = DoubleQuotedScalarString(COMMAND)
        else:
            if tag == "!include_dir_merge_named":
                config = within(config / f"{NAME}.yaml")
            document = yaml.load(config.read_text(encoding="utf-8")) if config.exists() else None
            commands = document if document is not None else CommentedMap()
            document = commands
    if tag != "!include_dir_named":
        if not isinstance(commands, dict):
            raise ValueError("the shell_command configuration format could not be merged")
        if NAME in commands and commands[NAME] != COMMAND:
            raise ValueError("the HassBuddy calendar command name is already in use")
        if NAME in commands:
            write_atomic(script, script_bytes)
            return False
        commands[NAME] = DoubleQuotedScalarString(COMMAND)
    elif config.exists() and commands == COMMAND:
        write_atomic(script, script_bytes)
        return False
    original = config.read_bytes() if config.exists() else None
    if original is not None:
        backup = within(config.with_name(config.name + ".before-hassbuddy-calendar"))
        if not backup.exists():
            write_atomic(backup, original, stat.S_IMODE(config.stat().st_mode))
    output = StringIO()
    yaml.dump(document, output)
    write_atomic(script, script_bytes)
    return write_atomic(config, output.getvalue().encode("utf-8"))


if __name__ == "__main__":
    try:
        print("configured" if install(Path(sys.argv[1])) else "existing")
    except Exception as error:
        # YAML errors can include unrelated configuration content.
        message = str(error) if type(error) is ValueError else type(error).__name__
        print("Jewish Calendar setup needs attention: " + message, file=sys.stderr)
        sys.exit(1)
