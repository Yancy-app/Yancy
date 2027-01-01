
=head1 DESCRIPTION

This tests the editor backend, including route generation.

=head1 SEE ALSO

=cut

use Mojo::Base -strict;
use Test::More;
use Test::Mojo;
use FindBin qw( $Bin );
use Mojo::File qw( path );
use Yancy::Model;
use lib "".path( $Bin, '..', 'lib' );
use Local::Test qw( init_backend );
use Mojo::JSON qw( from_json encode_json true false );
use Mojolicious;
use Mojo::URL;
use Mojo::SQLite;
use File::Temp qw( tempfile );
use Yancy::Backend::Memory;
use Yancy::Backend::Sqlite;

local $ENV{MOJO_HOME} = path( $Bin, '..', 'share' );
my $schema = \%Local::Test::SCHEMA;
my ( $backend_url, $backend, %items ) = init_backend( $schema );
my $model = Yancy::Model->new(backend => $backend);

subtest 'editor handles all routes under given root' => sub {
    my $app = Mojolicious->new;
    $app->plugin( 'Yancy::Plugin::Editor' => { model => $model } );
    my $t = Test::Mojo->new( $app );

    subtest 'editor app routes' => sub {
      $t->get_ok( '/yancy/' )->status_is( 200 )
        ->text_is( title => 'Yancy Editor' )
        ->content_like(qr{Yancy\.base\s*=\s*"/yancy"}, 'contains base URL')
        ;
      is_deeply( from_json( $t->tx->res->dom->at( '#app' )->attr( 'data-shortcuts' ) ), [],
          'shortcuts default to an empty array' );
      $t->get_ok( '/yancy/website/about' )->status_is( 200 )
        ->text_is( title => 'Yancy Editor' )
        ->content_like(qr{Yancy\.base\s*=\s*"/yancy"}, 'contains base URL')
        ;
    };

    subtest 'API routes' => sub {
      $t->get_ok( '/yancy/api' )->status_is( 200 )
        ->json_has( '/people', 'model schema route' );
    };

    subtest 'editor 404 page' => sub {
      # The editor replaces the default 404 template so that any missing
      # page can tell the editor to offer creating it.
      $t->get_ok( '/nonexistent' )->status_is( 404 )
        ->text_is( title => 'Page not found', 'editor 404 title' )
        ->content_like( qr{/editor/iframe\.es\.js}, 'includes iframe script' )
        ->content_like( qr{data-yancy-not-found}, 'marks page as not found' );
    };
};

subtest 'shortcuts on a custom editor route' => sub {
    my $shortcuts = [
        { label => 'Blog Posts', url => '/custom/editor/database/blog_posts' },
        { label => 'About "us" & <script>\'s', url => '/about?one=1&two=%22#section' },
        { label => 'Caf' . chr( 0xe9 ), url => '/' },
    ];
    my $app = Mojolicious->new;
    $app->plugin( 'Yancy::Plugin::Editor' => { model => $model } );
    $app->plugin( 'Yancy::Plugin::Editor' => {
        model => $model,
        route => '/custom/editor',
        shortcuts => $shortcuts,
    } );
    my $t = Test::Mojo->new( $app );
    $t->get_ok( '/custom/editor/' )->status_is( 200 )
        ->content_like( qr{data-shortcuts="\[\{&quot;}, 'JSON quotes are HTML escaped' );
    my $dom = $t->tx->res->dom;
    is_deeply( from_json( $dom->at( '#app' )->attr( 'data-shortcuts' ) ), $shortcuts,
        'ordered shortcuts round-trip through the HTML attribute' );
    is( $dom->find( 'script:not([src])' )->size, 1, 'label did not inject a script element' );
    is( $dom->find( '#app' )->size, 1, 'one app element' );
    $t->get_ok( '/yancy/' )->status_is( 200 );
    is_deeply( from_json( $t->tx->res->dom->at( '#app' )->attr( 'data-shortcuts' ) ), [],
        'shortcuts do not leak to another editor route' );
};

subtest 'invalid shortcuts are rejected at registration' => sub {
    my @invalid = (
        [ 'undefined config', undef ],
        [ 'scalar config', 'shortcuts' ],
        [ 'hash config', {} ],
        [ 'undefined entry', [ undef ] ],
        [ 'scalar entry', [ 'shortcut' ] ],
        [ 'array entry', [ [] ] ],
        [ 'missing label', [ { url => '/about' } ] ],
        [ 'undefined label', [ { label => undef, url => '/about' } ] ],
        [ 'empty label', [ { label => '', url => '/about' } ] ],
        [ 'reference label', [ { label => [], url => '/about' } ] ],
        [ 'missing URL', [ { label => 'About' } ] ],
        [ 'undefined URL', [ { label => 'About', url => undef } ] ],
        [ 'reference URL', [ { label => 'About', url => [] } ] ],
        [ 'empty URL', [ { label => 'About', url => '' } ] ],
        [ 'relative URL', [ { label => 'About', url => 'about' } ] ],
        [ 'absolute URL', [ { label => 'About', url => 'https://example.com/' } ] ],
        [ 'protocol-relative URL', [ { label => 'About', url => '//example.com/' } ] ],
        [ 'invalid later entry', [ { label => 'Home', url => '/' }, { label => 'Bad', url => '//example.com/' } ] ],
        [ 'backslash URL', [ { label => 'About', url => '/\\example.com/' } ] ],
        [ 'newline URL', [ { label => 'About', url => "/about\npage" } ] ],
        [ 'tab URL', [ { label => 'About', url => "/about\tpage" } ] ],
        [ 'DEL URL', [ { label => 'About', url => "/about\x7f" } ] ],
        [ 'C1 control URL', [ { label => 'About', url => "/about\x{85}" } ] ],
        [ 'space URL', [ { label => 'About', url => '/about page' } ] ],
        [ 'malformed percent escape', [ { label => 'About', url => '/about%2' } ] ],
    );
    for my $case ( @invalid ) {
        my ( $name, $shortcuts ) = @$case;
        my $app = Mojolicious->new;
        my $ok = eval {
            $app->plugin( 'Yancy::Plugin::Editor' => { model => $model, shortcuts => $shortcuts } );
            1;
        };
        ok( !$ok, "$name rejected" );
        like( $@, qr/Editor shortcut/i, "$name reports a shortcut configuration error" );
    }
};

subtest 'non-default backend' => sub {
    my $new_schema = {
        pets => {
            required => [qw( name type )],
            properties => {
                id => {
                    type => 'integer',
                    readOnly => true,
                },
                name => {
                    type => 'string',
                },
                is_good => {
                    type => 'boolean',
                },
                num_legs => {
                    type => 'integer',
                },
                equipment => {
                    type => 'array',
                },
                type => {
                    type => 'string',
                    enum => [qw( cat dog bird rat snake )],
                },
            },
        },
    };

    my $ted = {
        name => 'Theodore',
        type => 'cat',
        is_good => undef,
        num_legs => 4,
        equipment => [],
    };
    my $franklin = {
        name => 'Franklin',
        type => 'dog',
        is_good => 1, # All dogs are good
        num_legs => 4,
        equipment => ['blanket', 'collar'],
    };

    my $new_backend = Yancy::Backend::Memory->new( undef, $new_schema );
    $ted->{id} = $new_backend->create( pets => $ted );
    $franklin->{id} = $new_backend->create( pets => $franklin );
    my $new_model = Yancy::Model->new( backend => $new_backend );

    my $app = Mojolicious->new;
    # The "original" editor
    $app->plugin( 'Yancy::Plugin::Editor' => { model => $model } );
    # The "custom" editor
    $app->plugin( 'Yancy::Plugin::Editor' => {
        model => $new_model,
        route => '/pets/editor',
    } );

    my $t = Test::Mojo->new( $app );
    $t->get_ok( '/yancy/api' )->status_is( 200 )
      ->json_has( '/people', 'got original schema at original url' )
      ->or( sub { diag explain shift->tx->res->json } )
      ->get_ok( '/pets/editor/api' )->status_is( 200 )
      ->json_has( '/pets', 'got new schema at new url' )
      ->or( sub { diag explain shift->tx->res->json } )
      ->get_ok( '/pets/editor/api/pets/' . $ted->{id} )->status_is( 200 )
      ->json_is( $ted )
      ->get_ok( '/pets/editor/api/pets/' . $franklin->{id} )->status_is( 200 )
      ->json_is( $franklin )
      ->or( sub { diag explain shift->tx->res->json } )
      ;
};

subtest 'editor preview endpoint' => sub {
    my $preview_schema = {
        pages => {
            'x-id-field' => 'name',
            properties => {
                name => { type => 'string' }, page_id => { type => 'integer' },
                pattern => { type => 'string' }, params => { type => 'string' },
                schema => { type => 'string' },
            },
        },
        articles => {
            'x-id-field' => 'id',
            properties => {
                id => { type => 'integer' }, slug => { type => 'string' },
                title => { type => 'string' }, number => { type => 'integer' },
                status => { type => 'string' }, active => { type => 'boolean' },
                secret => { type => 'string', format => 'password' },
            },
        },
    };

    for my $kind ( qw( Memory Sqlite ) ) {
        subtest $kind => sub {
            my $backend;
            if ( $kind eq 'Memory' ) {
                local %Yancy::Backend::Memory::DATA;
                $backend = Yancy::Backend::Memory->new( undef, $preview_schema );
            }
            else {
                my ( $fh, $filename ) = tempfile( UNLINK => 1 );
                my $db = Mojo::SQLite->new( "sqlite:$filename" );
                $db->db->query( 'CREATE TABLE pages (name TEXT PRIMARY KEY, page_id INTEGER, pattern TEXT, params TEXT, schema TEXT)' );
                $db->db->query( 'CREATE TABLE articles (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, number INTEGER, status TEXT, active BOOLEAN, secret TEXT)' );
                $backend = Yancy::Backend::Sqlite->new( $db, $preview_schema );
            }
            exercise_preview( $backend, $preview_schema );
        };
    }
};

done_testing;

sub exercise_preview {
    my ( $backend, $schema ) = @_;
    for my $id ( 1 .. 25 ) {
        $backend->create( articles => {
            id => $id,
            slug => $id <= 13 ? "deny$id" : $id == 14 ? 'allowneedle' : "allow$id",
            title => $id == 1 || $id == 15 ? 'needle title' : "title$id",
            number => $id, status => $id <= 13 ? 'private' : 'public', active => $id > 13 ? 1 : 0, secret => 'secretword',
        } );
    }
    for my $id ( 100 .. 110 ) {
        $backend->create( articles => {
            id => $id, slug => $id == 110 ? 'valid' : undef,
            title => "incomplete$id", status => 'incomplete',
        } );
    }
    my $filter = { -and => [
        { slug => { -like => 'allow%' } },
        { -or => [ { status => 'public' }, { status => 'unlisted' } ] },
    ] };
    $backend->create( pages => {
        name => 'article', page_id => 42, pattern => '/:slug/:title/:number',
        params => encode_json( { schema => 'articles', filter => $filter } ),
    } );
    $backend->create( pages => {
        name => 'bad', page_id => 43, pattern => '/:slug', params => '{broken', schema => 'articles',
    } );
    $backend->create( pages => {
        name => 'override', page_id => 44, pattern => '/:slug', schema => 'articles',
        params => encode_json( { schema => 'missing', filter => { status => 'public' } } ),
    } );
    $backend->create( pages => {
        name => 'unsupported', page_id => 45, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => { status => { -bogus => 'public' } } } ),
    } );
    $backend->create( pages => {
        name => 'numeric', page_id => 46, pattern => '/:number', schema => 'articles',
        params => encode_json( { filter => { status => 'public' } } ),
    } );
    $backend->create( pages => {
        name => 'nullfilter', page_id => 47, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => undef } ),
    } );
    $backend->create( pages => {
        name => 'unknownschema', page_id => 48, pattern => '/:slug', schema => 'missing',
        params => '{}',
    } );
    $backend->create( pages => {
        name => 'unsupported-or', page_id => 49, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => { -or => [ { status => 'public' }, { status => { -bogus => 'x' } } ] } } ),
    } );
    $backend->create( pages => {
        name => 'boolean-overlap', page_id => 50, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => { -bool => 'active', active => 0 } } ),
    } );
    $backend->create( pages => {
        name => 'boolean', page_id => 51, pattern => '/:active', schema => 'articles', params => '{}',
    } );
    $backend->create( pages => {
        name => 'usable', page_id => 52, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => { status => 'incomplete' } } ),
    } );
    $backend->create( pages => {
        name => 'invalid-combination', page_id => 53, pattern => '/:slug', schema => 'articles',
        params => encode_json( { filter => { slug => { -like => 'allow%', -bogus => 'x' } } } ),
    } );
    my $model = Yancy::Model->new( backend => $backend, schema => $schema );
    my $article_schema = $model->schema( 'articles' )->json_schema;
    $article_schema->{ 'x-list-columns' } = [ 'slug' ];
    my $app = Mojolicious->new;
    $app->plugin( 'Yancy::Plugin::Editor' => { model => $model, route => '/custom/editor' } );
    my $t = Test::Mojo->new( $app );
    my $url = '/custom/editor/api-preview/42';

    $t->get_ok( $url )->status_is( 200 )->json_is( '/total' => 12 );
    is scalar( $t->tx->res->json->{ items }->@* ), 10, 'filter applies before hard 10-item limit';
    ok !grep( { $_->{ status } ne 'public' || exists $_->{ secret } } $t->tx->res->json->{ items }->@* ),
        'all returned items respect filter and omit passwords';
    $t->get_ok( "$url?search=needle" )->status_is( 200 )->json_is( '/total' => 1 );
    is_deeply [ sort map { $_->{ id } } $t->tx->res->json->{ items }->@* ], [ 14 ],
        'search matches only the first list column and keeps the page filter';
    $t->get_ok( "$url?search=deny" )->status_is( 200 )->json_is( '/total' => 0 )->json_is( '/items' => [] );
    $t->get_ok( "$url?search=15" )->status_is( 200 )->json_is( '/total' => 1 )->json_is( '/items/0/id' => 15 );
    $t->get_ok( "$url?search=secretword" )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( "$url?search=missing" )->status_is( 200 )->json_is( '/items' => [] );
    $t->get_ok( "$url?%24limit=1000&%24match=any" )->status_is( 200 )->json_is( '/total' => 12 );
    is scalar( $t->tx->res->json->{ items }->@* ), 10, 'client cannot override limit or filter';
    $t->get_ok( '/custom/editor/api-preview/44' )->status_is( 200 )->json_is( '/total' => 12 );
    my $exact = Mojo::URL->new( '/custom/editor/api-preview/44' );
    $exact->query( values => encode_json( { slug => 'allow25' } ) );
    $t->get_ok( $exact )->status_is( 200 )->json_is( '/total' => 1 )->json_is( '/items/0/id' => 25 );
    $exact->query( values => encode_json( { slug => 'allow2' } ) );
    $t->get_ok( $exact )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/999' )->status_is( 404 );
    $t->get_ok( '/custom/editor/api-preview/43' )->status_is( 500 )->json_is( '/error' => 'Unable to load preview items' );
    $t->get_ok( '/custom/editor/api-preview/45?search=allow' )->status_is( 500 )->json_is( '/error' => 'Unable to load preview items' );
    $article_schema->{ 'x-list-columns' } = [ 'number' ];
    $t->get_ok( '/custom/editor/api-preview/46?search=15' )->status_is( 200 )->json_is( '/total' => 1 )->json_is( '/items/0/id' => 15 );
    $t->get_ok( '/custom/editor/api-preview/46?search=015.0' )->status_is( 200 )->json_is( '/total' => 1 );
    $t->get_ok( '/custom/editor/api-preview/46?search=15.5' )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/46?search=1' )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/46?search=word' )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/47' )->status_is( 500 );
    $t->get_ok( '/custom/editor/api-preview/48' )->status_is( 500 );
    $t->get_ok( '/custom/editor/api-preview/49' )->status_is( 500 );
    $article_schema->{ 'x-list-columns' } = [ 'active' ];
    $t->get_ok( '/custom/editor/api-preview/50?search=allow' )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/51?search=TRUE' )->status_is( 200 )->json_is( '/total' => 12 );
    $t->get_ok( '/custom/editor/api-preview/51?search=False' )->status_is( 200 )->json_is( '/total' => 13 );
    $t->get_ok( '/custom/editor/api-preview/51?search=yes' )->status_is( 200 )->json_is( '/total' => 0 );
    $t->get_ok( '/custom/editor/api-preview/52' )->status_is( 200 )->json_is( '/total' => 1 )
        ->json_is( '/items/0/slug' => 'valid' );
    $t->get_ok( '/custom/editor/api-preview/53' )->status_is( 500 );

    $article_schema->{ 'x-list-columns' } = [ 'title', 'slug' ];
    $t->get_ok( '/custom/editor/api-preview/44?search=needle' )->status_is( 200 )
        ->json_is( '/label_field' => 'title' )->json_is( '/total' => 1 );
    is_deeply [ sort map { $_->{ id } } $t->tx->res->json->{ items }->@* ], [ 15 ],
        'search ignores a matching URL field and keeps the page filter';
    delete $article_schema->{ 'x-list-columns' };
    $article_schema->{ properties }{ title }{ 'x-order' } = 0;
    $t->get_ok( '/custom/editor/api-preview/44?search=needle' )->status_is( 200 )
        ->json_is( '/label_field' => 'title' )->json_is( '/total' => 1 );
    $article_schema->{ 'x-list-columns' } = [ 'active' ];
    $t->get_ok( '/custom/editor/api-preview/44?search=1' )->status_is( 200 )
        ->json_is( '/label_field' => 'active' )->json_is( '/total' => 12 );
    $t->get_ok( '/custom/editor/api-preview/44?search=0' )->status_is( 200 )
        ->json_is( '/total' => 0 );
    delete $article_schema->{ 'x-list-columns' };
    $article_schema->{ properties }{ aardvark } = true;
    $t->get_ok( '/custom/editor/api-preview/44?search=needle' )->status_is( 200 )
        ->json_is( '/label_field' => 'title' )->json_is( '/total' => 1 );
    delete $article_schema->{ properties }{ aardvark };
    delete $article_schema->{ properties }{ title }{ 'x-order' };
}
