"""Create and verify a local voice prompt from an owner-provided recording."""
import argparse
import dataclasses
import hashlib
import json
import os
from pathlib import Path
import shutil


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_profile(directory):
    directory = Path(directory)
    info = json.loads((directory / 'voice-prompt.json').read_text(encoding='utf-8'))
    if sha(directory / 'voice-prompt.pt') != info['prompt_sha256'] or sha(directory / 'reference.wav') != info['reference_sha256']:
        raise ValueError('The saved voice prompt or reference changed')
    return info


def create(model_path, reference, transcript, destination, voice_id):
    if destination.exists():
        raise ValueError('Choose a new profile directory to preserve existing voices')
    text = transcript.read_text(encoding='utf-8-sig').strip()
    if not 10 <= len(text) <= 1000:
        raise ValueError('A transcript of the reference recording is required')
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1')
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(4)
    model = Qwen3TTSModel.from_pretrained(str(model_path), device_map='cuda:0', dtype=torch.bfloat16,
                                        attn_implementation='sdpa', local_files_only=True)
    prompt = model.create_voice_clone_prompt(ref_audio=str(reference), ref_text=text, x_vector_only_mode=False)
    destination.mkdir(parents=True)
    shutil.copyfile(reference, destination / 'reference.wav')
    (destination / 'reference-text.txt').write_text(text + '\n', encoding='utf-8')
    payload = [{field.name: (getattr(item, field.name).detach().cpu() if torch.is_tensor(getattr(item, field.name))
                             else getattr(item, field.name)) for field in dataclasses.fields(item)} for item in prompt]
    torch.save(payload, destination / 'voice-prompt.pt')
    info = {'voice_id': voice_id, 'reference_sha256': sha(destination / 'reference.wav'),
            'prompt_sha256': sha(destination / 'voice-prompt.pt'), 'ref_text': text, 'x_vector_only_mode': False}
    (destination / 'voice-prompt.json').write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding='utf-8')
    read_profile(destination)
    print('Local voice profile created and verified', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('model', 'reference', 'transcript', 'destination'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--voice-id', required=True)
    args = parser.parse_args()
    create(args.model, args.reference, args.transcript, args.destination, args.voice_id)
