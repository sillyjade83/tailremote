# TailRemote Touch

Lewis Orton과 기여자들이 개발한 [TailRemote](https://github.com/LewisOrton/tailremote)를 독립적으로 유지 관리하는 포크입니다. 호스트는 Windows 10/11 x64 전용입니다. iPhone, iPad, Android, Windows, macOS, Linux의 호환 브라우저에서 접속할 수 있으며 지원되는 환경에서는 PWA로 설치할 수 있습니다.

## 연결하기

1. 직접 빌드하거나 신뢰할 수 있는 테스트 패키지의 SHA-256을 확인하세요. 설치 프로그램을 실행하거나 ZIP 전체를 풀고 `TailRemoteTouch.exe`를 실행하세요. 테스트 패키지는 서명되지 않았습니다.
2. 트레이 패널에서 연결 주소를 확인하세요. Tailscale은 HTTPS 7453, LAN 직접 연결은 HTTP 7454를 사용합니다. 직접 연결은 신뢰할 수 있는 네트워크 또는 암호화된 VPN에서만 사용하고 링크와 QR 코드는 비공개로 유지하세요.
3. 터치 모드, 트랙패드, 빠른 키 모음, 세로 화면 여백 정렬을 지원합니다. H.264 및 AV1 성능은 기기와 브라우저에 따라 달라집니다.

원격 잠금 해제에는 Windows 서비스가 필요합니다. 이전 설정은 자동으로 가져오지 않습니다. 복구 후 페이지를 새로 고치세요. iOS 홈 화면에 이전 이름이나 아이콘이 남을 수 있습니다.

[English](../../README.md) · [Windows x64](../../windows/README.md) · [CLI](../../SKILL.md) · [GNU AGPL-3.0](../../LICENSE) · [Third-party notices](../../THIRD_PARTY_LICENSES.md)
