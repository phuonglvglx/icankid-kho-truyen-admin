-- TỰ SINH bởi scripts/generate-seed-sql.mjs – đừng sửa tay.
-- Nạp truyện mẫu vào database. Idempotent: truyện đã tồn tại thì bỏ qua, không ghi đè.
-- Chạy SAU khi đã áp dụng đủ các migration. Chạy bằng SQL Editor của Supabase Dashboard (quyền postgres).

do $seed$
declare
  v_draft uuid;
  v_pub   uuid;
  v_page  uuid;
begin
  if not exists (select 1 from public.stories where id = 'tho-con-va-cu-ca-rot-vang') then
    insert into public.stories (id, category, cover_image, status)
    values ('tho-con-va-cu-ca-rot-vang', 'animals', '/illustrations/s1-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('tho-con-va-cu-ca-rot-vang', 'draft', 'Thỏ con và củ cà rốt vàng', 'Thỏ Bông tìm thấy một củ cà rốt lấp lánh. Liệu bạn ấy sẽ ăn một mình hay chia cho bạn?') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s1-1.svg', 'Thỏ Bông đứng trong vườn hoa buổi sáng'),
        (v_page, 1, 'text', 'Sáng nay, Thỏ Bông thức dậy thật sớm. Cậu nhảy chân sáo ra vườn để tìm bữa sáng.', null, ''),
        (v_page, 2, 'text', 'Bỗng, Thỏ Bông thấy một thứ gì đó lấp lánh dưới bụi hoa.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s1-2.svg', 'Thỏ Bông nhìn thấy củ cà rốt vàng lấp lánh'),
        (v_page, 1, 'text', 'Đó là một củ cà rốt màu vàng óng ánh! Thỏ Bông chưa từng thấy củ cà rốt nào đẹp đến thế.', null, ''),
        (v_page, 2, 'text', '“Mình sẽ ăn thật ngon!” Thỏ Bông reo lên.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s1-3.svg', 'Vịt Mơ đứng cạnh Thỏ Bông bên hồ nước'),
        (v_page, 1, 'text', 'Đúng lúc ấy, Vịt Mơ chạy tới, bụng réo ùng ục. “Thỏ ơi, mình đói quá!” Vịt Mơ nói nhỏ.', null, ''),
        (v_page, 2, 'text', 'Thỏ Bông nhìn củ cà rốt, rồi nhìn bạn. Cậu mỉm cười.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s1-4.svg', 'Thỏ Bông và Vịt Mơ chia nhau củ cà rốt'),
        (v_page, 1, 'text', 'Thỏ Bông bẻ củ cà rốt làm đôi. “Chúng mình cùng ăn nhé!”', null, ''),
        (v_page, 2, 'text', 'Hai bạn cùng ăn và thấy củ cà rốt ngọt hơn bao giờ hết. Có bạn cùng chia sẻ, niềm vui sẽ nhân đôi.', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('tho-con-va-cu-ca-rot-vang', 'published', 'Thỏ con và củ cà rốt vàng', 'Thỏ Bông tìm thấy một củ cà rốt lấp lánh. Liệu bạn ấy sẽ ăn một mình hay chia cho bạn?', '2026-12-02T08:30:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'rua-con-cham-ma-chac') then
    insert into public.stories (id, category, cover_image, status)
    values ('rua-con-cham-ma-chac', 'lessons', '/illustrations/s2-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('rua-con-cham-ma-chac', 'draft', 'Rùa con chậm mà chắc', 'Rùa Nâu đi rất chậm nhưng không bao giờ bỏ cuộc. Cuộc thi chạy hôm nay sẽ ra sao nhỉ?') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s2-1.svg', 'Rùa Nâu đi chậm rãi trong rừng, Thỏ Bông đứng nhìn'),
        (v_page, 1, 'text', 'Rùa Nâu rất thích chạy thi. Nhưng bạn ấy đi chậm lắm, mỗi bước chỉ nhích một chút xíu.', null, ''),
        (v_page, 2, 'text', 'Các bạn trong rừng cười: “Rùa ơi, bạn chậm quá!”', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s2-2.svg', 'Rùa Nâu và Thỏ Bông chuẩn bị thi chạy'),
        (v_page, 1, 'text', 'Rùa Nâu không buồn lâu. “Mình sẽ đi từng bước, không bỏ cuộc!” bạn ấy nói.', null, ''),
        (v_page, 2, 'text', 'Hôm sau, Thỏ Bông rủ Rùa thi chạy đến chân đồi hoa.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s2-3.svg', 'Thỏ Bông đã chạy xa còn Rùa Nâu vẫn đều bước'),
        (v_page, 1, 'text', 'Thỏ phóng vèo một đoạn rồi nằm xuống nghỉ ngơi.', null, ''),
        (v_page, 2, 'text', 'Rùa vẫn đều đều bước đi, bước đi, bước đi…', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s2-4.svg', 'Rùa Nâu về đích bên lá cờ đỏ'),
        (v_page, 1, 'text', 'Khi Thỏ tỉnh dậy, Rùa đã chạm vạch đích! Mọi người vỗ tay thật to.', null, ''),
        (v_page, 2, 'text', 'Từ đó ai cũng nhớ: chậm mà chắc, kiên trì sẽ thành công.', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('rua-con-cham-ma-chac', 'published', 'Rùa con chậm mà chắc', 'Rùa Nâu đi rất chậm nhưng không bao giờ bỏ cuộc. Cuộc thi chạy hôm nay sẽ ra sao nhỉ?', '2026-12-01T14:00:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'voi-con-biet-chia-se') then
    insert into public.stories (id, category, cover_image, status)
    values ('voi-con-biet-chia-se', 'lessons', '/illustrations/s3-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('voi-con-biet-chia-se', 'draft', 'Voi con biết chia sẻ', 'Voi Bông có một giỏ táo đỏ thật to. Khi gặp Gấu Nâu đang đói, Voi Bông sẽ làm gì?') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s3-1.svg', 'Voi Bông ôm giỏ táo đỏ đi dạo'),
        (v_page, 1, 'text', 'Voi Bông có một giỏ táo đỏ thật to. Cậu ôm giỏ táo đi dạo, lòng vui phơi phới.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s3-2.svg', 'Voi Bông gặp Gấu Nâu đang ngồi buồn'),
        (v_page, 1, 'text', 'Trên đường, Voi Bông gặp Gấu Nâu đang ngồi buồn. “Bạn sao thế?”', null, ''),
        (v_page, 2, 'text', '“Mình quên mang đồ ăn trưa rồi,” Gấu Nâu thở dài.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s3-3.svg', 'Voi Bông đưa táo cho Gấu Nâu'),
        (v_page, 1, 'text', 'Voi Bông chợt nhớ lời mẹ: “Chia sẻ cho người khác sẽ mang lại niềm vui.”', null, ''),
        (v_page, 2, 'text', 'Cậu đưa cho Gấu hai quả táo to nhất.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s3-4.svg', 'Voi Bông và Gấu Nâu cùng ăn táo'),
        (v_page, 1, 'text', 'Gấu Nâu cảm ơn rối rít. Hai bạn ngồi cùng ăn táo dưới gốc cây.', null, ''),
        (v_page, 2, 'text', 'Voi Bông thấy lòng mình ấm áp lạ.', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('voi-con-biet-chia-se', 'published', 'Voi con biết chia sẻ', 'Voi Bông có một giỏ táo đỏ thật to. Khi gặp Gấu Nâu đang đói, Voi Bông sẽ làm gì?', '2026-11-28T10:15:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'meo-phi-hanh-gia') then
    insert into public.stories (id, category, cover_image, status)
    values ('meo-phi-hanh-gia', 'adventure', '/illustrations/s4-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('meo-phi-hanh-gia', 'draft', 'Mèo phi hành gia', 'Một đêm nọ, chiếc tàu vũ trụ nhỏ xuất hiện trước cửa nhà Mèo Mướp. Chuyến phiêu lưu bắt đầu!') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s4-1.svg', 'Mèo Mướp đứng cạnh chiếc tàu vũ trụ dưới trăng'),
        (v_page, 1, 'text', 'Mèo Mướp luôn mơ được bay lên vũ trụ.', null, ''),
        (v_page, 2, 'text', 'Một đêm, chiếc tàu nhỏ của bạn ấy xuất hiện ngay trước cửa nhà.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s4-2.svg', 'Tàu vũ trụ bay giữa các vì sao'),
        (v_page, 1, 'text', 'Vút! Tàu bay lên cao, qua những đám mây, qua cả mặt trăng sáng bạc.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s4-3.svg', 'Mèo Mướp đứng trên hành tinh tím cùng các ngôi sao nhảy múa'),
        (v_page, 1, 'text', 'Mèo Mướp đáp xuống một hành tinh màu tím.', null, ''),
        (v_page, 2, 'text', 'Ở đó có những ngôi sao nhỏ nhảy múa như đom đóm.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s4-4.svg', 'Mèo Mướp vẫy tay chào các vì sao'),
        (v_page, 1, 'text', 'Mèo Mướp vẫy tay chào các vì sao rồi bay về nhà.', null, ''),
        (v_page, 2, 'text', 'Dưới chăn ấm, bạn ấy mỉm cười: đó là một giấc mơ thật đẹp.', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('meo-phi-hanh-gia', 'published', 'Mèo phi hành gia', 'Một đêm nọ, chiếc tàu vũ trụ nhỏ xuất hiện trước cửa nhà Mèo Mướp. Chuyến phiêu lưu bắt đầu!', '2026-11-25T19:45:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'be-mai-va-khu-vuon-than-ky') then
    insert into public.stories (id, category, cover_image, status)
    values ('be-mai-va-khu-vuon-than-ky', 'fairy-tale', '/illustrations/s5-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('be-mai-va-khu-vuon-than-ky', 'draft', 'Bé Mai và khu vườn thần kỳ', 'Người ta kể rằng, vào sáng sớm, những bông hoa trong vườn bà ngoại biết nói chuyện.') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s5-1.svg', 'Bé Mai đứng trong khu vườn nhỏ sau nhà bà ngoại'),
        (v_page, 1, 'text', 'Sau nhà bà ngoại có một khu vườn nhỏ.', null, ''),
        (v_page, 2, 'text', 'Bé Mai nghe nói, vào buổi sáng sớm, những đóa hoa sẽ biết nói chuyện.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s5-2.svg', 'Một bông hoa vàng biết cười chào Bé Mai'),
        (v_page, 1, 'text', 'Sáng hôm sau, Mai dậy thật sớm và nhẹ nhàng bước vào vườn.', null, ''),
        (v_page, 2, 'text', '“Chào Mai!” – một bông hoa vàng thì thầm.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s5-3.svg', 'Bé Mai lắng nghe những bông hoa kể chuyện'),
        (v_page, 1, 'text', 'Hoa kể cho Mai nghe: chỉ cần tưới nước mỗi ngày và nói lời dịu dàng, khu vườn sẽ luôn nở rộ.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s5-4.svg', 'Khu vườn rực rỡ dưới cầu vồng'),
        (v_page, 1, 'text', 'Từ đó, ngày nào Mai cũng chăm vườn.', null, ''),
        (v_page, 2, 'text', 'Khu vườn rực rỡ sắc màu, và ai đi qua cũng mỉm cười.', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('be-mai-va-khu-vuon-than-ky', 'published', 'Bé Mai và khu vườn thần kỳ', 'Người ta kể rằng, vào sáng sớm, những bông hoa trong vườn bà ngoại biết nói chuyện.', '2026-11-20T07:00:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'vit-con-tim-me') then
    insert into public.stories (id, category, cover_image, status)
    values ('vit-con-tim-me', 'animals', '/illustrations/s6-cover.svg', 'published');
    insert into public.story_versions (story_id, kind, title, description)
    values ('vit-con-tim-me', 'draft', 'Vịt con tìm mẹ', 'Vịt Mơ mải đuổi theo bướm vàng nên lạc mất mẹ. Ai sẽ giúp bé vịt tìm lại mẹ đây?') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s6-1.svg', 'Vịt Mơ đuổi theo chú bướm vàng'),
        (v_page, 1, 'text', 'Vịt Mơ mải đuổi theo chú bướm vàng, đến khi nhìn lại thì mẹ và các anh chị đã đi đâu mất.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s6-2.svg', 'Vịt Mơ đứng một mình bên hồ nước'),
        (v_page, 1, 'text', 'Vịt Mơ òa khóc. “Quạc quạc… mẹ ơi, mẹ ở đâu?”', null, ''),
        (v_page, 2, 'text', 'Tiếng khóc nhỏ vang lên bên hồ nước.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 3) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s6-3.svg', 'Thỏ Bông đến giúp Vịt Mơ'),
        (v_page, 1, 'text', 'Thỏ Bông nghe thấy, liền chạy đến. “Đừng sợ, mình sẽ giúp bạn!”', null, ''),
        (v_page, 2, 'text', 'Hai bạn cùng đi dọc bờ hồ tìm mẹ.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 4) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s6-4.svg', 'Vịt Mơ chạy ùa vào lòng Vịt mẹ'),
        (v_page, 1, 'text', 'Kia rồi! Vịt mẹ đang gọi con. Vịt Mơ chạy ùa vào lòng mẹ.', null, ''),
        (v_page, 2, 'text', '“Từ nay con sẽ luôn đi cạnh mẹ!”', null, '');
    insert into public.story_versions (story_id, kind, title, description, published_at)
    values ('vit-con-tim-me', 'published', 'Vịt con tìm mẹ', 'Vịt Mơ mải đuổi theo bướm vàng nên lạc mất mẹ. Ai sẽ giúp bé vịt tìm lại mẹ đây?', '2026-11-15T16:20:00Z') returning id into v_pub;
    perform private.copy_version_content(v_draft, v_pub);
  end if;

  if not exists (select 1 from public.stories where id = 'gau-con-ngu-dong') then
    insert into public.stories (id, category, cover_image, status)
    values ('gau-con-ngu-dong', 'animals', '/illustrations/s7-cover.svg', 'review');
    insert into public.story_versions (story_id, kind, title, description)
    values ('gau-con-ngu-dong', 'draft', 'Gấu con ngủ đông', 'Mùa đông đến, Gấu Nâu tìm một hang ấm để ngủ thật ngon.') returning id into v_draft;
    insert into public.story_pages (version_id, page_number) values (v_draft, 1) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s7-1.svg', 'Gấu Nâu vươn vai ngáp dài trong rừng'),
        (v_page, 1, 'text', 'Mùa đông đến, trời lạnh buốt. Gấu Nâu vươn vai ngáp dài, tìm một hang động ấm áp.', null, '');
    insert into public.story_pages (version_id, page_number) values (v_draft, 2) returning id into v_page;
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values
        (v_page, 0, 'image', null, '/illustrations/s7-2.svg', 'Gấu Nâu ngủ ngon dưới bầu trời đêm'),
        (v_page, 1, 'text', 'Gấu cuộn tròn trong chiếc chăn lá. Chẳng mấy chốc, bạn ấy đã ngáy khò khò.', null, '');
  end if;

  if not exists (select 1 from public.stories where id = 'be-na-va-cau-vong') then
    insert into public.stories (id, category, cover_image, status)
    values ('be-na-va-cau-vong', 'fairy-tale', '/illustrations/s8-cover.svg', 'draft');
    insert into public.story_versions (story_id, kind, title, description)
    values ('be-na-va-cau-vong', 'draft', 'Bé Na và cầu vồng', 'Bản nháp: chưa có nội dung. Admin có thể thêm trang thủ công hoặc tải PDF.') returning id into v_draft;
  end if;

  if not exists (select 1 from public.stories where id = 'gau-con-tim-mat-ong') then
    insert into public.stories (id, category, cover_image, status)
    values ('gau-con-tim-mat-ong', 'adventure', '/illustrations/s9-cover.svg', 'processing');
    insert into public.story_versions (story_id, kind, title, description)
    values ('gau-con-tim-mat-ong', 'draft', 'Gấu con tìm mật ong', 'PDF đang được trích xuất văn bản và hình ảnh.') returning id into v_draft;
  end if;
end
$seed$;
