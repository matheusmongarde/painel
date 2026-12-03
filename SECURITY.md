# Segurança e modelo de implantação

## Uso previsto

O Painel Digital atual é software local para uma **rede LAN confiável**. O servidor escuta em `0.0.0.0` por padrão para que TVs e Players da rede consigam acessá-lo.

As rotas administrativas do Painel — criação e exclusão de telas, biblioteca, publicação, pareamento, fila e controles — **não possuem autenticação de usuário**. O `bindingToken` autentica o Player em endpoints de manifesto, revisão, eventos, ACK e status; ele não transforma o Painel em um serviço público.

## Regras de implantação

- Não exponha a porta do Painel diretamente à Internet.
- Não faça port forwarding indiscriminado da porta 3000 no roteador.
- Use conexão manual e a opção de substituir vínculo somente em ambiente confiável.
- Restrinja a porta no firewall à rede local necessária.
- Se precisar de acesso remoto, prefira VPN. Alternativamente, use reverse proxy com HTTPS e autenticação, segmentação de rede e controles apropriados.
- Uma publicação realmente pública exige hardening específico e revisão de segurança; isso não faz parte da configuração atual.

## Tokens e dados locais

O Painel armazena binding tokens e estado operacional dentro de `painel/storage`. Proteja essa pasta com as permissões do sistema operacional, não a publique e inclua-a em backups somente se os backups também forem protegidos.

O Player mantém vínculo, cursor de eventos e cache no armazenamento privado do aplicativo Android. Desinstalar/limpar os dados do aplicativo remove essa associação local.

## Assinatura Android

O pacote comercial não inclui keystore, `.jks`, `local.properties`, senha ou credencial de loja. Gere sua própria chave e mantenha senhas fora do projeto. Consulte `docs/DEVELOPER_GUIDE.md`.

## Relato e manutenção

Ao personalizar o sistema, revise especialmente autenticação, uploads, exposição da rede, armazenamento de tokens e permissões Android. Não inclua segredos em `.env`, `gradle.properties` versionado ou scripts de build.

## Dependências conhecidas

Verificado em 2026-12-03 com `npm audit`.

No Painel, o runtime exige `next` 16.5.0 ou superior. Com essa versão, `npm audit --omit=dev` não reporta vulnerabilidades de runtime. Versões anteriores permanecem afetadas: `next` 16.3.2, por exemplo, reporta 1 crítica (CVE-2026-75604, RCE) e 2 altas (`sharp` e `source-map-js`), todas corrigidas ao subir para `next` 16.5.0 e `sharp` 0.35.6. Rode `npm audit --omit=dev` antes de publicar e não fixe versões anteriores a 16.5.0.

No Player, o `npm audit` reporta 23 avisos transitivos (10 moderados, 11 altos e 2 críticos em `cross-spawn` e `shell-quote`). A cadeia é a do Expo/Metro usada para preparar e empacotar o aplicativo; `npm audit fix` resolve parte deles, mas os avisos ligados ao `expo` exigem migração de versão principal. Esses pacotes continuam instalados mesmo sendo de build. Não execute `npm audit fix --force` sem testar: ele pode trocar a versão principal e quebrar o projeto nativo. Planeje a migração do Expo como manutenção técnica e faça builds somente com projetos/arquivos confiáveis.
