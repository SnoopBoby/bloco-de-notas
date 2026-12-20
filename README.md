# Bloco de notas

Bloco de notas pessoal com **criptografia ponta a ponta**: notas com formatação, planilhas com fórmulas, links, imagens, pastas e etiquetas.
O app roda no navegador (GitHub Pages) e guarda tudo cifrado. A sincronização entre aparelhos usa o Supabase, que só recebe blocos cifrados.

## Como funciona o armazenamento

```
Navegador (GitHub Pages)                        Supabase (opcional)
┌──────────────────────────────┐               ┌─────────────────────────┐
│ senha mestra ─Argon2id─► KEK │               │ vaults: cabeçalho       │
│ KEK abre a chave de dados    │  só blocos    │ items:  id, iv, ct, rev │
│ notas ─AES-256-GCM─► blocos ─┼── cifrados ──►│ (RLS: cada conta só vê  │
│ IndexedDB guarda os blocos   │               │  os próprios dados)     │
└──────────────────────────────┘               └─────────────────────────┘
```

- **Senha mestra**: passa pelo Argon2id (64 MiB, 3 iterações) e abre a chave de dados. Nunca sai do aparelho.
- **Chave de recuperação**: 25 caracteres mostrados uma vez ao criar o cofre. Abre o cofre se a senha for esquecida.
- **Sem a senha e sem a chave de recuperação, as notas não podem ser recuperadas.** Nem pelo Supabase, nem por ninguém.
- Cada nota, planilha, pasta e imagem é um bloco cifrado separado. O id do item entra como dado autenticado, então um bloco não pode ser trocado por outro.
- Imagens são reduzidas (até 1600 px, WebP) antes de cifrar.
- Itens na lixeira são apagados de vez depois de 30 dias.
- O cofre tranca sozinho depois de 15 minutos sem uso (configurável).

## Funções

- **Notas**: títulos, negrito, itálico, sublinhado, riscado, cores, destaque, listas, lista de tarefas, citação, código, alinhamento, tabelas, linha divisória.
- **Links**: botão ou Ctrl+K; links colados viram links sozinhos. Ctrl+clique abre.
- **Imagens**: do aparelho (botão, colar ou arrastar) ou por endereço. Tamanhos pequeno, médio, grande e largura total.
- **Planilhas**: fórmulas em português ou inglês (`=SOMA(A1:A5)`, `=MÉDIA(...)`, `=SE(A1>10;"sim";"não")`, `MÍNIMO`, `MÁXIMO`, `CONT.NÚM`, `ARRED`, `CONCATENAR`, `E`, `OU`, `HOJE`...), números no formato brasileiro (`1.234,56`, `R$ 12,90`, `15%`), negrito, alinhamento, cor de fundo, inserir/apagar linhas e colunas (as fórmulas se ajustam), ordenar, copiar e colar com outras planilhas, importar e exportar CSV.
- **Organização**: pastas e subpastas (arraste notas para elas), etiquetas, fixar no topo, busca no título, etiquetas e conteúdo, ordenação, lixeira.
- **Dados**: exportar tudo em JSON (não cifrado) e importar de volta; baixar nota em HTML.

## Publicar no GitHub Pages

1. No plano gratuito do GitHub, o Pages só publica repositórios **públicos**. Isso é seguro aqui: o código fica visível, mas as notas ficam cifradas no seu navegador e no Supabase. Para tornar público: Settings > General > Danger Zone > Change visibility.
2. Em **Settings > Pages**, em "Build and deployment", escolha **Source: GitHub Actions**.
3. Faça um push na `main` (ou rode o workflow "Publicar no GitHub Pages" em Actions). O endereço fica `https://<seu-usuario>.github.io/bloco-de-notas/`.

## Ligar a sincronização (Supabase)

1. Crie uma conta em [supabase.com](https://supabase.com) e um projeto novo (plano Free).
2. Em **SQL Editor > New query**, cole o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**.
3. Em **Authentication > URL Configuration**, coloque o endereço do seu GitHub Pages em **Site URL** (é para onde o e-mail de confirmação manda você).
4. Em **Project Settings > API**, copie o **Project URL** e a chave **anon / publishable**. Nunca use a `service_role`.
5. No app, abra **Configurações > Sincronização**, cole os dois, crie a conta (e-mail + senha) e confirme pelo e-mail.
6. Em outro aparelho, abra o app, escolha **"Já uso em outro dispositivo"**, entre com a mesma conta e digite a senha mestra.

Opcional: para não digitar o endereço e a chave em cada aparelho, crie as variáveis `SUPABASE_URL` e `SUPABASE_ANON_KEY` em **Settings > Secrets and variables > Actions > Variables**. O próximo deploy já vem configurado.

Observação: no plano Free, o Supabase pausa o projeto depois de uma semana sem uso. Os dados ficam guardados; é só reativar no painel.

## Desenvolvimento

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # testes de fórmulas, criptografia e armazenamento
npm run build   # gera dist/
```

Código: `src/crypto.js` (cofre), `src/store.js` (itens cifrados), `src/sync.js` (Supabase), `src/editor.js` (notas), `src/sheet.js` + `src/formula.js` (planilhas), `src/main.js` (interface).
