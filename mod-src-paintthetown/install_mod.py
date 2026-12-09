"""Installer / Uninstaller for AgivaPaintMod (Paint the Town - Godot 4.7)."""

import argparse
import os
import shutil
from pathlib import Path

DEFAULT_GAME_DIR = Path(r"C:\Users\PC\Downloads\Paint.the.Town")
SRC_DIR = Path(__file__).resolve().parent / "agiva_mod"


def install(game_dir: Path) -> None:
    if not (game_dir / "PaintTheTown.exe").exists():
        raise FileNotFoundError(f"PaintTheTown.exe tidak ditemukan di {game_dir}")

    target_mod_dir = game_dir / "agiva_mod"
    target_mod_dir.mkdir(parents=True, exist_ok=True)

    copied = []
    for gd_file in sorted(SRC_DIR.glob("*.gd")):
        dst = target_mod_dir / gd_file.name
        shutil.copy2(gd_file, dst)
        copied.append(gd_file.name)

    boot_path = (target_mod_dir / "agiva_boot.gd").as_posix()
    override_path = game_dir / "override.cfg"
    override_path.write_text(f'[autoload]\nAgivaPaintMod="*{boot_path}"\n', encoding="utf-8")

    print(f"[Install] Copied {len(copied)} scripts to {target_mod_dir}: {', '.join(copied)}")
    print(f"[Install] Wrote {override_path} -> *{boot_path}")


def uninstall(game_dir: Path) -> None:
    override_path = game_dir / "override.cfg"
    if override_path.exists():
        override_path.unlink()
        print(f"[Uninstall] Removed {override_path}")

    target_mod_dir = game_dir / "agiva_mod"
    if target_mod_dir.exists():
        shutil.rmtree(target_mod_dir)
        print(f"[Uninstall] Removed {target_mod_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Install or uninstall AgivaPaintMod for Paint the Town.")
    parser.add_argument("--game-dir", type=Path, default=DEFAULT_GAME_DIR, help="Path to Paint the Town folder")
    parser.add_argument("--uninstall", action="store_true", help="Remove mod files and override.cfg")
    args = parser.parse_args()

    if args.uninstall:
        uninstall(args.game_dir)
    else:
        install(args.game_dir)


if __name__ == "__main__":
    main()
